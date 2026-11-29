import { INestApplication, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  IntegrationDirection,
  InvoiceStatus,
  PostingType,
} from '@prisma/client';
import Stripe from 'stripe';
import request from 'supertest';
import { AppModule } from '../src/app.module';
import { GL_ACCOUNTS } from '../src/common/contracts';
import { PrismaService } from '../src/prisma/prisma.service';
import { StripeClientService } from '../src/stripe/stripe-client.service';

describe('SAP O2C Stripe Payment Clearing Flow (e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let stripeClientService: StripeClientService;
  let sessionsCreateSpy: jest.SpyInstance;

  const testWebhookSecret = 'whsec_test_signing_secret';
  const createdInvoiceIds: string[] = [];
  const createdEventIds: string[] = [];
  let preExistingLogIds: string[] = [];

  beforeAll(async () => {
    app = await NestFactory.create(AppModule, {
      rawBody: true,
      logger: ['error', 'warn'],
    });
    app.useGlobalPipes(
      new ValidationPipe({
        whitelist: true,
        transform: true,
      }),
    );
    await app.init();

    prisma = app.get(PrismaService);
    stripeClientService = app.get(StripeClientService);

    jest
      .spyOn(stripeClientService, 'getWebhookSecret')
      .mockReturnValue(testWebhookSecret);

    const existingLogs = await prisma.integrationLog.findMany({
      select: { id: true },
    });
    preExistingLogIds = existingLogs.map((l) => l.id);

    sessionsCreateSpy = jest
      .spyOn(stripeClientService.getClient().checkout.sessions, 'create')
      .mockImplementation(async (params) => {
        const invoiceId = params?.metadata?.invoiceId ?? 'unknown';
        const sessionId = `cs_test_e2e_${invoiceId}`;
        return {
          id: sessionId,
          object: 'checkout.session',
          url: `https://checkout.stripe.com/c/pay/${sessionId}`,
          payment_status: 'unpaid',
          status: 'open',
          metadata: params?.metadata ?? {},
          client_reference_id: params?.client_reference_id ?? null,
        } as unknown as Stripe.Response<Stripe.Checkout.Session>;
      });
  });

  afterAll(async () => {
    if (prisma) {
      if (createdInvoiceIds.length > 0) {
        const clearingDocs = await prisma.clearingDocument.findMany({
          where: { invoiceId: { in: createdInvoiceIds } },
          select: { id: true },
        });
        const clearingDocIds = clearingDocs.map((c) => c.id);

        if (clearingDocIds.length > 0) {
          await prisma.journalEntry.deleteMany({
            where: { clearingDocumentId: { in: clearingDocIds } },
          });
          await prisma.clearingDocument.deleteMany({
            where: { id: { in: clearingDocIds } },
          });
        }

        await prisma.invoice.deleteMany({
          where: { id: { in: createdInvoiceIds } },
        });
      }

      if (createdEventIds.length > 0) {
        await prisma.webhookEvent.deleteMany({
          where: { providerEventId: { in: createdEventIds } },
        });
      }

      await prisma.integrationLog.deleteMany({
        where: { id: { notIn: preExistingLogIds } },
      });
    }

    jest.restoreAllMocks();
    if (app) {
      await app.close();
    }
  });

  it('GET / serves the SAP Monitor dashboard HTML and GET /api/invoices lists seeded invoices', async () => {
    const dashboardRes = await request(app.getHttpServer()).get('/').expect(200);
    expect(dashboardRes.text).toContain('SAP FI-AR');
    expect(dashboardRes.text).toContain('Invoices');

    const invoicesRes = await request(app.getHttpServer())
      .get('/api/invoices')
      .expect(200);
    expect(Array.isArray(invoicesRes.body)).toBe(true);
    const numbers = (invoicesRes.body as Array<{ invoiceNumber: string }>).map(
      (i) => i.invoiceNumber,
    );
    expect(numbers).toEqual(
      expect.arrayContaining([
        'INV-2026-0001',
        'INV-2026-0002',
        'INV-2026-0003',
      ]),
    );
  });

  it('creates an invoice, initiates Stripe Checkout (PENDING_PAYMENT), rejects invalid webhook signatures, clears FI ledger once, enforces idempotency, and expires pending sessions', async () => {
    // 1. Create Invoice #1
    const createRes = await request(app.getHttpServer())
      .post('/api/invoices')
      .send({
        customerName: 'E2E Test Robotics GmbH',
        customerCode: 'CUST-E2E-001',
        amountCents: 250000,
        currency: 'usd',
      })
      .expect(201);

    const invoice1 = createRes.body as {
      id: string;
      invoiceNumber: string;
      status: InvoiceStatus;
      amountCents: number;
    };
    createdInvoiceIds.push(invoice1.id);
    expect(invoice1.status).toBe(InvoiceStatus.OPEN);
    expect(invoice1.amountCents).toBe(250000);

    // 2. Trigger POST /api/invoices/:id/pay -> PENDING_PAYMENT + OUTBOUND IntegrationLog
    const payRes = await request(app.getHttpServer())
      .post(`/api/invoices/${invoice1.id}/pay`)
      .expect(201);

    expect(payRes.body).toMatchObject({
      checkoutUrl: `https://checkout.stripe.com/c/pay/cs_test_e2e_${invoice1.id}`,
      sessionId: `cs_test_e2e_${invoice1.id}`,
      invoiceNumber: invoice1.invoiceNumber,
    });
    expect(sessionsCreateSpy).toHaveBeenCalledTimes(1);

    const updatedInv1 = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice1.id },
    });
    expect(updatedInv1.status).toBe(InvoiceStatus.PENDING_PAYMENT);
    expect(updatedInv1.stripeSessionId).toBe(`cs_test_e2e_${invoice1.id}`);

    const outboundLogs = await prisma.integrationLog.findMany({
      where: {
        direction: IntegrationDirection.OUTBOUND,
        referenceNumber: invoice1.invoiceNumber,
      },
    });
    expect(outboundLogs.length).toBeGreaterThanOrEqual(1);

    // 3. Reject webhook with invalid stripe-signature -> HTTP 400 + INBOUND IntegrationLog(400)
    const invalidPayload = JSON.stringify({
      id: 'evt_e2e_invalid_sig',
      object: 'event',
      type: 'checkout.session.completed',
    });
    await request(app.getHttpServer())
      .post('/api/webhooks/stripe')
      .set('stripe-signature', 't=1700000000,v1=invalid_hmac_signature')
      .set('Content-Type', 'application/json')
      .send(invalidPayload)
      .expect(400);

    const invalidSigLogs = await prisma.integrationLog.findMany({
      where: {
        direction: IntegrationDirection.INBOUND,
        httpStatus: 400,
      },
    });
    expect(invalidSigLogs.length).toBeGreaterThanOrEqual(1);

    // 4. Signed checkout.session.completed webhook -> 1 ClearingDocument, 2 balanced JournalEntry rows, Invoice PAID
    const completedEventId = `evt_e2e_completed_${invoice1.id}`;
    createdEventIds.push(completedEventId);

    const completedPayload = JSON.stringify({
      id: completedEventId,
      object: 'event',
      api_version: '2026-11-18.endive',
      created: Math.floor(Date.now() / 1000),
      type: 'checkout.session.completed',
      data: {
        object: {
          id: `cs_test_e2e_${invoice1.id}`,
          object: 'checkout.session',
          payment_status: 'paid',
          payment_intent: `pi_e2e_${invoice1.id}`,
          amount_total: 250000,
          currency: 'usd',
          client_reference_id: invoice1.id,
          metadata: {
            invoiceId: invoice1.id,
            invoiceNumber: invoice1.invoiceNumber,
          },
        },
      },
    });

    const completedSignature = stripeClientService
      .getClient()
      .webhooks.generateTestHeaderString({
        payload: completedPayload,
        secret: testWebhookSecret,
      });

    const webhookOkRes = await request(app.getHttpServer())
      .post('/api/webhooks/stripe')
      .set('stripe-signature', completedSignature)
      .set('Content-Type', 'application/json')
      .send(completedPayload)
      .expect(200);

    expect(webhookOkRes.body).toMatchObject({
      received: true,
      eventId: completedEventId,
    });

    const paidInvoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice1.id },
    });
    expect(paidInvoice.status).toBe(InvoiceStatus.PAID);
    expect(paidInvoice.clearingDocNumber).toMatch(/^CLR-\d{4}-\d{4}$/);

    const clearingDocs = await prisma.clearingDocument.findMany({
      where: { invoiceId: invoice1.id },
      include: { journalEntries: true },
    });
    expect(clearingDocs).toHaveLength(1);
    expect(clearingDocs[0].clearingDocNumber).toBe(
      paidInvoice.clearingDocNumber,
    );
    expect(clearingDocs[0].journalEntries).toHaveLength(2);
    expect(clearingDocs[0].journalEntries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          glAccount: GL_ACCOUNTS.BANK_STRIPE,
          postingType: PostingType.DEBIT,
          amountCents: 250000,
        }),
        expect.objectContaining({
          glAccount: GL_ACCOUNTS.AR_CUSTOMER,
          postingType: PostingType.CREDIT,
          amountCents: 250000,
        }),
      ]),
    );

    const ledgerRes = await request(app.getHttpServer())
      .get('/api/accounting/ledger')
      .expect(200);
    expect(
      (ledgerRes.body as { clearingDocuments: Array<{ invoiceId: string }> })
        .clearingDocuments,
    ).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ invoiceId: invoice1.id }),
      ]),
    );

    // 5. Idempotency Test: Replay exact same signed checkout.session.completed event
    const replaySignature = stripeClientService
      .getClient()
      .webhooks.generateTestHeaderString({
        payload: completedPayload,
        secret: testWebhookSecret,
      });

    const replayRes = await request(app.getHttpServer())
      .post('/api/webhooks/stripe')
      .set('stripe-signature', replaySignature)
      .set('Content-Type', 'application/json')
      .send(completedPayload)
      .expect(200);

    expect(replayRes.body).toMatchObject({
      received: true,
      duplicate: true,
    });

    const clearingDocsAfterReplay = await prisma.clearingDocument.findMany({
      where: { invoiceId: invoice1.id },
      include: { journalEntries: true },
    });
    expect(clearingDocsAfterReplay).toHaveLength(1);
    expect(clearingDocsAfterReplay[0].journalEntries).toHaveLength(2);

    // 6. checkout.session.expired reverts a PENDING_PAYMENT invoice to EXPIRED
    const createRes2 = await request(app.getHttpServer())
      .post('/api/invoices')
      .send({
        customerName: 'E2E Expiry Check Ltd.',
        customerCode: 'CUST-E2E-002',
        amountCents: 75000,
        currency: 'usd',
      })
      .expect(201);

    const invoice2 = createRes2.body as {
      id: string;
      invoiceNumber: string;
    };
    createdInvoiceIds.push(invoice2.id);

    await request(app.getHttpServer())
      .post(`/api/invoices/${invoice2.id}/pay`)
      .expect(201);

    const expiredEventId = `evt_e2e_expired_${invoice2.id}`;
    createdEventIds.push(expiredEventId);

    const expiredPayload = JSON.stringify({
      id: expiredEventId,
      object: 'event',
      api_version: '2026-11-18.endive',
      created: Math.floor(Date.now() / 1000),
      type: 'checkout.session.expired',
      data: {
        object: {
          id: `cs_test_e2e_${invoice2.id}`,
          object: 'checkout.session',
          status: 'expired',
          client_reference_id: invoice2.id,
          metadata: {
            invoiceId: invoice2.id,
            invoiceNumber: invoice2.invoiceNumber,
          },
        },
      },
    });

    const expiredSignature = stripeClientService
      .getClient()
      .webhooks.generateTestHeaderString({
        payload: expiredPayload,
        secret: testWebhookSecret,
      });

    await request(app.getHttpServer())
      .post('/api/webhooks/stripe')
      .set('stripe-signature', expiredSignature)
      .set('Content-Type', 'application/json')
      .send(expiredPayload)
      .expect(200);

    const expiredInvoice = await prisma.invoice.findUniqueOrThrow({
      where: { id: invoice2.id },
    });
    expect(expiredInvoice.status).toBe(InvoiceStatus.EXPIRED);
  });
});
