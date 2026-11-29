import { BadRequestException } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import {
  IntegrationDirection,
  InvoiceStatus,
  WebhookEventStatus,
} from '@prisma/client';
import { FiClearingService } from '../accounting/fi-clearing.service';
import { IntegrationLogService } from '../logging/integration-log.service';
import { PrismaService } from '../prisma/prisma.service';
import { StripeClientService } from '../stripe/stripe-client.service';
import { StripeWebhookService } from './stripe-webhook.service';

describe('StripeWebhookService', () => {
  let service: StripeWebhookService;
  let constructEventMock: jest.Mock;
  let prismaMock: {
    webhookEvent: {
      findUnique: jest.Mock;
      create: jest.Mock;
    };
    invoice: {
      findUnique: jest.Mock;
      findFirst: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
    };
    $transaction: jest.Mock;
  };
  let fiClearingMock: {
    postPaymentClearing: jest.Mock;
  };
  let integrationLogMock: {
    recordLog: jest.Mock;
  };

  beforeEach(async () => {
    constructEventMock = jest.fn();
    fiClearingMock = {
      postPaymentClearing: jest.fn(),
    };
    integrationLogMock = {
      recordLog: jest.fn().mockResolvedValue({}),
    };

    prismaMock = {
      webhookEvent: {
        findUnique: jest.fn(),
        create: jest.fn(),
      },
      invoice: {
        findUnique: jest.fn(),
        findFirst: jest.fn(),
        update: jest.fn(),
        updateMany: jest.fn(),
      },
      $transaction: jest.fn(async (fn: (tx: unknown) => Promise<unknown>) =>
        fn(prismaMock),
      ),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripeWebhookService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: StripeClientService,
          useValue: {
            getClient: () => ({
              webhooks: {
                constructEvent: constructEventMock,
              },
            }),
            getWebhookSecret: () => 'whsec_test_signing_secret',
          },
        },
        {
          provide: IntegrationLogService,
          useValue: integrationLogMock,
        },
        {
          provide: FiClearingService,
          useValue: fiClearingMock,
        },
      ],
    }).compile();

    service = module.get<StripeWebhookService>(StripeWebhookService);
  });

  it('rejects missing rawBody or stripe-signature with BadRequestException and logs HTTP 400', async () => {
    await expect(
      service.handleStripeWebhook(undefined, 't=1,v1=abc'),
    ).rejects.toThrow(BadRequestException);

    await expect(
      service.handleStripeWebhook(Buffer.from('{}'), undefined),
    ).rejects.toThrow(BadRequestException);

    expect(integrationLogMock.recordLog).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: IntegrationDirection.INBOUND,
        httpStatus: 400,
      }),
    );
  });

  it('rejects invalid signature and writes INBOUND IntegrationLog with httpStatus 400', async () => {
    constructEventMock.mockImplementation(() => {
      throw new Error('No signatures found matching the expected signature');
    });

    await expect(
      service.handleStripeWebhook(
        Buffer.from('{"id":"evt_bad"}'),
        't=123,v1=bad_sig',
      ),
    ).rejects.toThrow(BadRequestException);

    expect(integrationLogMock.recordLog).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: IntegrationDirection.INBOUND,
        referenceNumber: 'INVALID_SIGNATURE',
        httpStatus: 400,
      }),
    );
    expect(fiClearingMock.postPaymentClearing).not.toHaveBeenCalled();
  });

  it('returns duplicate: true without posting clearing when WebhookEvent already exists', async () => {
    const rawBody = Buffer.from('{"id":"evt_dup_1","type":"checkout.session.completed"}');
    constructEventMock.mockReturnValue({
      id: 'evt_dup_1',
      type: 'checkout.session.completed',
      data: { object: { id: 'cs_test_dup' } },
    });
    prismaMock.webhookEvent.findUnique.mockResolvedValue({
      id: 'we_1',
      providerEventId: 'evt_dup_1',
      eventType: 'checkout.session.completed',
      status: WebhookEventStatus.PROCESSED,
    });

    const result = await service.handleStripeWebhook(rawBody, 't=1,v1=valid');

    expect(result).toMatchObject({
      received: true,
      duplicate: true,
      eventId: 'evt_dup_1',
      status: WebhookEventStatus.IGNORED,
    });
    expect(fiClearingMock.postPaymentClearing).not.toHaveBeenCalled();
    expect(integrationLogMock.recordLog).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: IntegrationDirection.INBOUND,
        referenceNumber: 'evt_dup_1',
        httpStatus: 200,
      }),
    );
  });

  it('atomically records WebhookEvent and posts FI clearing on checkout.session.completed', async () => {
    const rawBody = Buffer.from('{"id":"evt_paid_1","type":"checkout.session.completed"}');
    constructEventMock.mockReturnValue({
      id: 'evt_paid_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_paid_1',
          payment_status: 'paid',
          payment_intent: 'pi_test_paid_1',
          amount_total: 125000,
          client_reference_id: 'inv_1',
          metadata: { invoiceId: 'inv_1' },
        },
      },
    });

    prismaMock.webhookEvent.findUnique.mockResolvedValue(null);
    prismaMock.webhookEvent.create.mockResolvedValue({
      id: 'we_paid_1',
      providerEventId: 'evt_paid_1',
      eventType: 'checkout.session.completed',
      status: WebhookEventStatus.PROCESSED,
    });
    fiClearingMock.postPaymentClearing.mockResolvedValue({
      id: 'clr_1',
      clearingDocNumber: 'CLR-2026-0001',
      invoiceId: 'inv_1',
      paymentProviderRef: 'pi_test_paid_1',
      amountCents: 125000,
      journalEntries: [],
    });

    const result = await service.handleStripeWebhook(rawBody, 't=1,v1=valid');

    expect(result).toMatchObject({
      received: true,
      eventId: 'evt_paid_1',
      status: WebhookEventStatus.PROCESSED,
    });
    expect(prismaMock.webhookEvent.create).toHaveBeenCalledWith({
      data: {
        providerEventId: 'evt_paid_1',
        eventType: 'checkout.session.completed',
        status: WebhookEventStatus.PROCESSED,
      },
    });
    expect(fiClearingMock.postPaymentClearing).toHaveBeenCalledWith(
      prismaMock,
      'inv_1',
      'pi_test_paid_1',
      125000,
    );
  });

  it('reverts a PENDING_PAYMENT invoice to EXPIRED on checkout.session.expired', async () => {
    const rawBody = Buffer.from('{"id":"evt_exp_1","type":"checkout.session.expired"}');
    constructEventMock.mockReturnValue({
      id: 'evt_exp_1',
      type: 'checkout.session.expired',
      data: {
        object: {
          id: 'cs_test_exp_1',
          metadata: { invoiceId: 'inv_exp_1' },
        },
      },
    });

    prismaMock.webhookEvent.findUnique.mockResolvedValue(null);
    prismaMock.webhookEvent.create.mockResolvedValue({
      id: 'we_exp_1',
      providerEventId: 'evt_exp_1',
      eventType: 'checkout.session.expired',
      status: WebhookEventStatus.PROCESSED,
    });
    prismaMock.invoice.findUnique.mockResolvedValue({
      id: 'inv_exp_1',
      status: InvoiceStatus.PENDING_PAYMENT,
      stripeSessionId: 'cs_test_exp_1',
    });
    prismaMock.invoice.findFirst.mockResolvedValue({
      id: 'inv_exp_1',
      status: InvoiceStatus.PENDING_PAYMENT,
      stripeSessionId: 'cs_test_exp_1',
    });
    prismaMock.invoice.update.mockResolvedValue({
      id: 'inv_exp_1',
      status: InvoiceStatus.EXPIRED,
    });
    prismaMock.invoice.updateMany.mockResolvedValue({ count: 1 });

    const result = await service.handleStripeWebhook(rawBody, 't=1,v1=valid');

    expect(result).toMatchObject({
      received: true,
      eventId: 'evt_exp_1',
      status: WebhookEventStatus.PROCESSED,
    });
    expect(prismaMock.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv_exp_1' },
      data: { status: InvoiceStatus.EXPIRED },
    });
    expect(fiClearingMock.postPaymentClearing).not.toHaveBeenCalled();
  });

  it('ignores checkout.session.completed when payment_status is unpaid', async () => {
    const rawBody = Buffer.from('{"id":"evt_unpaid_1","type":"checkout.session.completed"}');
    constructEventMock.mockReturnValue({
      id: 'evt_unpaid_1',
      type: 'checkout.session.completed',
      data: {
        object: {
          id: 'cs_test_unpaid_1',
          payment_status: 'unpaid',
          metadata: { invoiceId: 'inv_unpaid_1' },
        },
      },
    });

    prismaMock.webhookEvent.findUnique.mockResolvedValue(null);
    prismaMock.webhookEvent.create.mockResolvedValue({
      id: 'we_unpaid_1',
      providerEventId: 'evt_unpaid_1',
      eventType: 'checkout.session.completed',
      status: WebhookEventStatus.IGNORED,
    });

    const result = await service.handleStripeWebhook(rawBody, 't=1,v1=valid');

    expect(result).toMatchObject({
      received: true,
      eventId: 'evt_unpaid_1',
      status: WebhookEventStatus.IGNORED,
    });
    expect(prismaMock.webhookEvent.create).toHaveBeenCalledWith({
      data: {
        providerEventId: 'evt_unpaid_1',
        eventType: 'checkout.session.completed',
        status: WebhookEventStatus.IGNORED,
      },
    });
    expect(fiClearingMock.postPaymentClearing).not.toHaveBeenCalled();
  });
});
