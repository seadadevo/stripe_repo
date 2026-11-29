import {
  BadRequestException,
  HttpException,
  HttpStatus,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  IntegrationDirection,
  InvoiceStatus,
  Prisma,
  WebhookEventStatus,
} from '@prisma/client';
import Stripe from 'stripe';
import { FiClearingService } from '../accounting/fi-clearing.service';
import { WebhookAckResponse } from '../common/contracts';
import { IntegrationLogService } from '../logging/integration-log.service';
import {
  PrismaService,
  PrismaTransactionClient,
} from '../prisma/prisma.service';
import { StripeClientService } from '../stripe/stripe-client.service';

const WEBHOOK_ENDPOINT = 'POST /api/webhooks/stripe';

/**
 * SAP_MAPPING: SAP SICF Inbound HTTP Handler & IDoc Inbound Processing Service
 * (SICF / EDIDC Idempotency Ledger / BAPI_ACC_DOCUMENT_POST + BAPI_TRANSACTION_COMMIT / SLG1).
 * Verifies Stripe HMAC signatures on raw payloads, deduplicates events by EDIDC providerEventId,
 * and triggers atomic FI-AR payment clearing inside a single database LUW.
 */
@Injectable()
export class StripeWebhookService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeClientService: StripeClientService,
    private readonly fiClearingService: FiClearingService,
    private readonly integrationLogService: IntegrationLogService,
  ) {}

  /**
   * SAP_MAPPING: SICF IF_HTTP_EXTENSION~HANDLE_REQUEST & IDOC_INPUT_STRIPE Entry Point.
   * Enforces raw-body HMAC verification, checks EDIDC idempotency, dispatches Checkout Session
   * lifecycle events atomically, and persists an SLG1 audit log for every inbound request.
   */
  async handleStripeWebhook(
    rawBody: Buffer | undefined,
    signature: string | string[] | undefined,
  ): Promise<WebhookAckResponse> {
    const validSignatureHeader = this.normalizeSignatureHeader(signature);

    if (!rawBody || rawBody.length === 0 || !validSignatureHeader) {
      const errorMessage =
        !rawBody || rawBody.length === 0
          ? 'Missing raw request body for Stripe webhook signature verification'
          : 'Missing Stripe-Signature header';

      await this.recordInboundLog({
        referenceNumber: 'INVALID_SIGNATURE',
        httpStatus: HttpStatus.BAD_REQUEST,
        requestPayload: rawBody
          ? this.safeParseRawBody(rawBody)
          : { hasRawBody: false, hasSignature: Boolean(validSignatureHeader) },
        responsePayload: {
          received: false,
          error: errorMessage,
        },
        errorMessage,
      });

      throw new BadRequestException(errorMessage);
    }

    let event: Stripe.Event;
    try {
      const webhookSecret = this.stripeClientService.getWebhookSecret();
      event = this.stripeClientService
        .getClient()
        .webhooks.constructEvent(rawBody, validSignatureHeader, webhookSecret);
    } catch (error: unknown) {
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Invalid Stripe webhook signature';

      await this.recordInboundLog({
        referenceNumber: 'INVALID_SIGNATURE',
        httpStatus: HttpStatus.BAD_REQUEST,
        requestPayload: this.safeParseRawBody(rawBody),
        responsePayload: {
          received: false,
          error: 'Invalid Stripe webhook signature',
        },
        errorMessage,
      });

      throw new BadRequestException(
        `Invalid Stripe webhook signature: ${errorMessage}`,
      );
    }

    const existingEvent = await this.prisma.webhookEvent.findUnique({
      where: { providerEventId: event.id },
    });

    if (existingEvent) {
      return this.acknowledgeDuplicateEvent(event);
    }

    try {
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
          return await this.handleCheckoutSessionFulfillment(event);
        case 'checkout.session.expired':
          return await this.handleCheckoutSessionStatusTransition(
            event,
            InvoiceStatus.EXPIRED,
            'session expiration',
          );
        case 'checkout.session.async_payment_failed':
          return await this.handleCheckoutSessionStatusTransition(
            event,
            InvoiceStatus.FAILED,
            'async payment failure',
          );
        default:
          return await this.recordIgnoredEvent(
            event,
            `Unhandled Stripe event type ${event.type} ignored`,
          );
      }
    } catch (error: unknown) {
      if (this.isPrismaUniqueConstraintError(error)) {
        return this.acknowledgeDuplicateEvent(event);
      }

      const httpStatus =
        error instanceof HttpException
          ? error.getStatus()
          : HttpStatus.INTERNAL_SERVER_ERROR;
      const errorMessage =
        error instanceof Error
          ? error.message
          : 'Unexpected error processing Stripe webhook event';

      await this.recordInboundLog({
        referenceNumber: event.id,
        httpStatus,
        requestPayload: event,
        responsePayload: {
          received: false,
          eventId: event.id,
          eventType: event.type,
          error: errorMessage,
        },
        errorMessage,
      });

      throw error;
    }
  }

  /**
   * SAP_MAPPING: BAPI_TRANSACTION_COMMIT LUW for `checkout.session.completed` and
   * `checkout.session.async_payment_succeeded`. Gates clearing on `payment_status !== 'unpaid'`,
   * persists EDIDC WebhookEvent (`PROCESSED`), and executes `FiClearingService.postPaymentClearing`.
   */
  private async handleCheckoutSessionFulfillment(
    event: Stripe.Event,
  ): Promise<WebhookAckResponse> {
    const session = event.data.object as Stripe.Checkout.Session;

    if (session.payment_status === 'unpaid') {
      return this.recordIgnoredEvent(
        event,
        'Checkout session payment_status is unpaid; waiting for async payment settlement',
      );
    }

    const providerRef = this.extractProviderReference(session);
    const metadataInvoiceId =
      session.metadata?.invoiceId ?? session.client_reference_id ?? null;

    const result = await this.prisma.$transaction(async (tx) => {
      let targetInvoiceId = metadataInvoiceId;
      let invoiceAmountCents: number | null = session.amount_total ?? null;

      if (!targetInvoiceId || invoiceAmountCents === null) {
        const matchedInvoice = await this.resolveInvoiceForSession(tx, session);
        if (!matchedInvoice) {
          if (metadataInvoiceId) {
            throw new NotFoundException(
              `Invoice ${metadataInvoiceId} not found for Checkout Session ${session.id}`,
            );
          }

          await tx.webhookEvent.create({
            data: {
              providerEventId: event.id,
              eventType: event.type,
              status: WebhookEventStatus.IGNORED,
            },
          });

          return {
            ignored: true as const,
            message: `No matching invoice found for Checkout Session ${session.id}`,
          };
        }

        targetInvoiceId = matchedInvoice.id;
        if (invoiceAmountCents === null) {
          invoiceAmountCents = matchedInvoice.amountCents;
        }
      }

      await tx.webhookEvent.create({
        data: {
          providerEventId: event.id,
          eventType: event.type,
          status: WebhookEventStatus.PROCESSED,
        },
      });

      const clearingDoc = await this.fiClearingService.postPaymentClearing(
        tx,
        targetInvoiceId,
        providerRef,
        invoiceAmountCents,
      );

      return {
        ignored: false as const,
        clearingDocNumber: clearingDoc.clearingDocNumber,
      };
    });

    if (result.ignored) {
      return this.finalizeInboundAck(event, {
        received: true,
        eventId: event.id,
        eventType: event.type,
        status: WebhookEventStatus.IGNORED,
        message: result.message,
      });
    }

    return this.finalizeInboundAck(event, {
      received: true,
      eventId: event.id,
      eventType: event.type,
      status: WebhookEventStatus.PROCESSED,
      clearingDocNumber: result.clearingDocNumber,
      message: `Payment cleared with FI document ${result.clearingDocNumber}`,
    });
  }

  /**
   * SAP_MAPPING: SAP LUW Non-Clearing Status Transition Handler — records EDIDC WebhookEvent
   * (`PROCESSED` when an invoice transitions, `IGNORED` otherwise) and updates `PENDING_PAYMENT`
   * BSID customer items to `EXPIRED` or `FAILED`.
   */
  private async handleCheckoutSessionStatusTransition(
    event: Stripe.Event,
    targetStatus: typeof InvoiceStatus.EXPIRED | typeof InvoiceStatus.FAILED,
    reasonLabel: string,
  ): Promise<WebhookAckResponse> {
    const session = event.data.object as Stripe.Checkout.Session;

    const transition = await this.prisma.$transaction(async (tx) => {
      const invoice = await this.resolveInvoiceForSession(tx, session);
      const eventStatus = invoice
        ? WebhookEventStatus.PROCESSED
        : WebhookEventStatus.IGNORED;

      await tx.webhookEvent.create({
        data: {
          providerEventId: event.id,
          eventType: event.type,
          status: eventStatus,
        },
      });

      if (!invoice || invoice.status !== InvoiceStatus.PENDING_PAYMENT) {
        return {
          transitioned: false as const,
          status: eventStatus,
          invoiceLabel: invoice?.invoiceNumber ?? invoice?.id ?? null,
        };
      }

      const updated = await tx.invoice.update({
        where: { id: invoice.id },
        data: { status: targetStatus },
      });

      return {
        transitioned: true as const,
        status: eventStatus,
        invoiceLabel:
          updated.invoiceNumber ?? invoice.invoiceNumber ?? updated.id,
      };
    });

    return this.finalizeInboundAck(event, {
      received: true,
      eventId: event.id,
      eventType: event.type,
      status: transition.status,
      message: transition.transitioned
        ? `Invoice ${transition.invoiceLabel} marked ${targetStatus} after ${reasonLabel}`
        : `No active PENDING_PAYMENT invoice updated for ${reasonLabel}`,
    });
  }

  /**
   * SAP_MAPPING: EDIDC Ignored Event Persistence — records unhandled or unpaid Stripe events
   * in the idempotency ledger (`IGNORED`) and logs an HTTP 200 acknowledgement in SLG1.
   */
  private async recordIgnoredEvent(
    event: Stripe.Event,
    message: string,
  ): Promise<WebhookAckResponse> {
    await this.prisma.webhookEvent.create({
      data: {
        providerEventId: event.id,
        eventType: event.type,
        status: WebhookEventStatus.IGNORED,
      },
    });

    return this.finalizeInboundAck(event, {
      received: true,
      eventId: event.id,
      eventType: event.type,
      status: WebhookEventStatus.IGNORED,
      message,
    });
  }

  /**
   * SAP_MAPPING: SLG1 Inbound Acknowledgement Logger — persists HTTP 200 inbound log entry
   * and returns the structured EDIDS WebhookAckResponse.
   */
  private async finalizeInboundAck(
    event: Stripe.Event,
    ack: WebhookAckResponse,
  ): Promise<WebhookAckResponse> {
    await this.recordInboundLog({
      referenceNumber: event.id,
      httpStatus: HttpStatus.OK,
      requestPayload: event,
      responsePayload: ack,
    });

    return ack;
  }

  /**
   * SAP_MAPPING: EDIDC Duplicate Detection Response — logs and acknowledges replayed Stripe
   * deliveries without altering FI-AR invoices or ACDOCA/BSEG accounting entries.
   */
  private async acknowledgeDuplicateEvent(
    event: Stripe.Event,
  ): Promise<WebhookAckResponse> {
    const ack: WebhookAckResponse = {
      received: true,
      duplicate: true,
      eventId: event.id,
      eventType: event.type,
      status: WebhookEventStatus.IGNORED,
      message: 'Duplicate event ignored',
    };

    await this.recordInboundLog({
      referenceNumber: event.id,
      httpStatus: HttpStatus.OK,
      requestPayload: event,
      responsePayload: {
        received: true,
        duplicate: true,
        status: WebhookEventStatus.IGNORED,
        eventId: event.id,
        eventType: event.type,
      },
    });

    return ack;
  }

  /**
   * SAP_MAPPING: BSID/BSAD Customer Item Lookup by Checkout Session Metadata or `stripeSessionId`.
   */
  private async resolveInvoiceForSession(
    tx: PrismaTransactionClient,
    session: Stripe.Checkout.Session,
  ) {
    const candidateInvoiceId =
      session.metadata?.invoiceId ?? session.client_reference_id ?? null;

    if (candidateInvoiceId) {
      const byId = await tx.invoice.findUnique({
        where: { id: candidateInvoiceId },
      });
      if (byId) {
        return byId;
      }
    }

    if (session.id) {
      return tx.invoice.findFirst({
        where: { stripeSessionId: session.id },
      });
    }

    return null;
  }

  /**
   * SAP_MAPPING: External Payment Provider Reference Extractor (`BKPF-XBLNR` / PaymentIntent ID).
   */
  private extractProviderReference(session: Stripe.Checkout.Session): string {
    if (
      typeof session.payment_intent === 'string' &&
      session.payment_intent.length > 0
    ) {
      return session.payment_intent;
    }
    if (
      session.payment_intent &&
      typeof session.payment_intent === 'object' &&
      session.payment_intent.id
    ) {
      return session.payment_intent.id;
    }
    return session.id;
  }

  /**
   * SAP_MAPPING: SLG1 / BAL_LOG_MSG_ADD Wrapper for Inbound SICF Webhook Requests.
   */
  private async recordInboundLog(params: {
    referenceNumber: string;
    httpStatus: number;
    requestPayload: unknown;
    responsePayload: unknown;
    errorMessage?: string | null;
  }): Promise<void> {
    await this.integrationLogService.recordLog({
      direction: IntegrationDirection.INBOUND,
      endpoint: WEBHOOK_ENDPOINT,
      referenceNumber: params.referenceNumber,
      httpStatus: params.httpStatus,
      requestPayload: params.requestPayload,
      responsePayload: params.responsePayload,
      errorMessage: params.errorMessage ?? null,
    });
  }

  /**
   * SAP_MAPPING: Safe Raw Payload Parser for SLG1 Audit Logging (never parses secrets).
   */
  private safeParseRawBody(rawBody: Buffer): unknown {
    const text = rawBody.toString('utf8');
    try {
      return JSON.parse(text) as unknown;
    } catch {
      return {
        rawLength: rawBody.length,
        rawTextPreview: text.slice(0, 1000),
      };
    }
  }

  /**
   * SAP_MAPPING: SICF Request Header Normalizer — ensures `Stripe-Signature` is non-empty
   * and narrowed to `string | string[]` before HMAC verification.
   */
  private normalizeSignatureHeader(
    signature: string | string[] | undefined,
  ): string | string[] | null {
    if (typeof signature === 'string') {
      return signature.trim().length > 0 ? signature : null;
    }
    if (Array.isArray(signature)) {
      if (signature.length === 0) {
        return null;
      }
      if (signature.length === 1) {
        return signature[0].trim().length > 0 ? signature[0] : null;
      }
      return signature;
    }
    return null;
  }

  /**
   * SAP_MAPPING: OpenSQL Duplicate Key Exception Detector (SQLCODE -803 / Prisma `P2002`).
   */
  private isPrismaUniqueConstraintError(error: unknown): boolean {
    if (error instanceof Prisma.PrismaClientKnownRequestError) {
      return error.code === 'P2002';
    }
    return (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      (error as { code?: unknown }).code === 'P2002'
    );
  }
}
