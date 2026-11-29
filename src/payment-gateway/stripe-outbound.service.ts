import {
  BadGatewayException,
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IntegrationDirection, InvoiceStatus } from '@prisma/client';
import Stripe from 'stripe';
import { CreatePaymentSessionResponse } from '../common/contracts';
import { IntegrationLogService } from '../logging/integration-log.service';
import { PrismaService } from '../prisma/prisma.service';
import { StripeClientService } from '../stripe/stripe-client.service';

/**
 * SAP_MAPPING: SAP Outbound HTTP Payment Gateway Service (CL_HTTP_CLIENT / SM59 RFC Destination 'STRIPE_API').
 * Orchestrates outbound Stripe Checkout Session creation for OPEN/EXPIRED FI-AR invoices (BSID),
 * enforces deterministic idempotency keys, and records full request/response traces in SLG1.
 */
@Injectable()
export class StripeOutboundService {
  private static readonly CHECKOUT_ENDPOINT = 'POST /v1/checkout/sessions';
  private static readonly INTEGRATION_IDENTIFIER = 'sap_o2c_checkout_vxqmkzrt';

  constructor(
    private readonly prisma: PrismaService,
    private readonly stripeClientService: StripeClientService,
    private readonly integrationLogService: IntegrationLogService,
    private readonly configService: ConfigService,
  ) {}

  /**
   * SAP_MAPPING: Outbound Payment Initiation RFC (VF03 -> CL_HTTP_CLIENT->SEND -> SLG1 Trace).
   * Validates invoice eligibility (OPEN or EXPIRED), creates a Stripe Checkout Session using
   * dynamic payment methods and a state-scoped deterministic idempotency key, logs both success
   * and failure payloads to IntegrationLog, and transitions the invoice to PENDING_PAYMENT.
   */
  async createPaymentSession(
    invoiceId: string,
    returnBaseUrl?: string,
  ): Promise<CreatePaymentSessionResponse> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id: invoiceId },
    });

    if (!invoice) {
      throw new NotFoundException(
        `Invoice with id "${invoiceId}" was not found.`,
      );
    }

    if (
      invoice.status !== InvoiceStatus.OPEN &&
      invoice.status !== InvoiceStatus.EXPIRED
    ) {
      throw new ConflictException(
        `Invoice "${invoice.invoiceNumber}" has status "${invoice.status}" and is not eligible for payment initiation.`,
      );
    }

    const appUrl = this.resolveAppUrl(returnBaseUrl);
    const encodedInvoiceNumber = encodeURIComponent(invoice.invoiceNumber);

    const params: Stripe.Checkout.SessionCreateParams = {
      mode: 'payment',
      line_items: [
        {
          price_data: {
            currency: invoice.currency.toLowerCase(),
            unit_amount: invoice.amountCents,
            product_data: {
              name: `Invoice ${invoice.invoiceNumber}`,
              description: `${invoice.customerName} (${invoice.customerCode})`,
            },
          },
          quantity: 1,
        },
      ],
      client_reference_id: invoice.id,
      metadata: {
        invoiceId: invoice.id,
        invoiceNumber: invoice.invoiceNumber,
        customerCode: invoice.customerCode,
      },
      success_url: `${appUrl}/?checkout=success&invoice=${encodedInvoiceNumber}&session_id={CHECKOUT_SESSION_ID}`,
      cancel_url: `${appUrl}/?checkout=cancelled&invoice=${encodedInvoiceNumber}`,
      integration_identifier: StripeOutboundService.INTEGRATION_IDENTIFIER,
    };

    const idempotencyKey = `o2c-checkout-${invoice.id}-${invoice.status}-${invoice.updatedAt.getTime()}`;
    const requestPayload = {
      idempotencyKey,
      ...params,
    };

    let session: Stripe.Response<Stripe.Checkout.Session>;
    try {
      session = await this.stripeClientService
        .getClient()
        .checkout.sessions.create(params, { idempotencyKey });
    } catch (error: unknown) {
      const httpStatus = this.extractStripeHttpStatus(error);
      const errorMessage = this.extractErrorMessage(error);

      await this.integrationLogService.recordLog({
        direction: IntegrationDirection.OUTBOUND,
        endpoint: StripeOutboundService.CHECKOUT_ENDPOINT,
        referenceNumber: invoice.invoiceNumber,
        httpStatus,
        requestPayload,
        responsePayload: this.extractErrorPayload(error),
        errorMessage,
      });

      if (error instanceof HttpException) {
        throw error;
      }

      throw new BadGatewayException(
        `Stripe Checkout Session creation failed for ${invoice.invoiceNumber}: ${errorMessage}`,
      );
    }

    const httpStatus = this.extractResponseStatusCode(session);

    if (!session.url) {
      const missingUrlMessage = `Stripe Checkout Session "${session.id}" did not include a hosted checkout URL.`;
      await this.integrationLogService.recordLog({
        direction: IntegrationDirection.OUTBOUND,
        endpoint: StripeOutboundService.CHECKOUT_ENDPOINT,
        referenceNumber: invoice.invoiceNumber,
        httpStatus: httpStatus >= 400 ? httpStatus : 502,
        requestPayload,
        responsePayload: session,
        errorMessage: missingUrlMessage,
      });
      throw new BadGatewayException(missingUrlMessage);
    }

    await this.integrationLogService.recordLog({
      direction: IntegrationDirection.OUTBOUND,
      endpoint: StripeOutboundService.CHECKOUT_ENDPOINT,
      referenceNumber: invoice.invoiceNumber,
      httpStatus,
      requestPayload,
      responsePayload: session,
      errorMessage: null,
    });

    await this.prisma.invoice.update({
      where: { id: invoice.id },
      data: {
        status: InvoiceStatus.PENDING_PAYMENT,
        stripeSessionId: session.id,
      },
    });

    return {
      checkoutUrl: session.url,
      sessionId: session.id,
      invoiceNumber: invoice.invoiceNumber,
    };
  }

  /**
   * SAP_MAPPING: TVARVC Parameter Lookup for SAP Web Dispatcher / Portal Base Return URL.
   */
  private resolveAppUrl(overrideUrl?: string): string {
    const trimmedOverride = overrideUrl?.trim();
    if (trimmedOverride && /^https?:\/\//i.test(trimmedOverride)) {
      return trimmedOverride.replace(/\/+$/, '');
    }
    const configured = this.configService.get<string>('APP_URL')?.trim();
    const baseUrl =
      configured && configured.length > 0 ? configured : 'http://localhost:3000';
    return baseUrl.replace(/\/+$/, '');
  }

  /**
   * SAP_MAPPING: CL_HTTP_CLIENT->RESPONSE->GET_STATUS helper for successful Stripe responses.
   */
  private extractResponseStatusCode(session: Stripe.Checkout.Session): number {
    const maybeWithResponse = session as Stripe.Checkout.Session & {
      lastResponse?: { statusCode?: number };
    };
    return typeof maybeWithResponse.lastResponse?.statusCode === 'number'
      ? maybeWithResponse.lastResponse.statusCode
      : 200;
  }

  /**
   * SAP_MAPPING: CL_HTTP_CLIENT->GET_LAST_ERROR status extraction for failed outbound calls.
   */
  private extractStripeHttpStatus(error: unknown): number {
    if (
      error instanceof Stripe.errors.StripeError &&
      typeof error.statusCode === 'number'
    ) {
      return error.statusCode;
    }
    if (
      typeof error === 'object' &&
      error !== null &&
      'statusCode' in error &&
      typeof (error as { statusCode?: unknown }).statusCode === 'number'
    ) {
      return (error as { statusCode: number }).statusCode;
    }
    return 502;
  }

  /**
   * SAP_MAPPING: BAPIRET2-MESSAGE extraction helper for SLG1 outbound failure logging.
   */
  private extractErrorMessage(error: unknown): string {
    if (error instanceof Error && error.message) {
      return error.message;
    }
    return typeof error === 'string'
      ? error
      : 'Unknown Stripe outbound gateway error';
  }

  /**
   * SAP_MAPPING: Structured RFC fault payload serializer for SLG1 without exposing credentials.
   */
  private extractErrorPayload(error: unknown): unknown {
    if (error instanceof Stripe.errors.StripeError) {
      return {
        type: error.type,
        code: error.code ?? null,
        param: error.param ?? null,
        statusCode: error.statusCode ?? null,
        requestId: error.requestId ?? null,
        message: error.message,
        raw: error.raw ?? null,
      };
    }
    if (error instanceof Error) {
      return {
        name: error.name,
        message: error.message,
      };
    }
    return { error: String(error) };
  }
}
