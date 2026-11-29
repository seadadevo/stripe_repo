import { HttpException, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Test, TestingModule } from '@nestjs/testing';
import { IntegrationDirection, InvoiceStatus } from '@prisma/client';
import { IntegrationLogService } from '../logging/integration-log.service';
import { PrismaService } from '../prisma/prisma.service';
import { StripeClientService } from '../stripe/stripe-client.service';
import { StripeOutboundService } from './stripe-outbound.service';

describe('StripeOutboundService', () => {
  let service: StripeOutboundService;
  let sessionsCreateMock: jest.Mock;
  let prismaMock: {
    invoice: {
      findUnique: jest.Mock;
      update: jest.Mock;
    };
  };
  let integrationLogMock: {
    recordLog: jest.Mock;
  };

  beforeEach(async () => {
    sessionsCreateMock = jest.fn();
    prismaMock = {
      invoice: {
        findUnique: jest.fn(),
        update: jest.fn(),
      },
    };
    integrationLogMock = {
      recordLog: jest.fn().mockResolvedValue({}),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        StripeOutboundService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
        {
          provide: StripeClientService,
          useValue: {
            getClient: () => ({
              checkout: {
                sessions: {
                  create: sessionsCreateMock,
                },
              },
            }),
          },
        },
        {
          provide: IntegrationLogService,
          useValue: integrationLogMock,
        },
        {
          provide: ConfigService,
          useValue: {
            get: (key: string) =>
              key === 'APP_URL' ? 'http://localhost:3000' : undefined,
          },
        },
      ],
    }).compile();

    service = module.get<StripeOutboundService>(StripeOutboundService);
  });

  it('creates a Stripe Checkout Session without payment_method_types, updates invoice to PENDING_PAYMENT, and logs OUTBOUND traffic', async () => {
    const updatedAt = new Date('2026-11-26T12:00:00.000Z');
    prismaMock.invoice.findUnique.mockResolvedValue({
      id: 'inv_open_1',
      invoiceNumber: 'INV-2026-0001',
      customerName: 'Acme Industrial Supply Corp.',
      customerCode: 'CUST-100042',
      amountCents: 125000,
      currency: 'usd',
      status: InvoiceStatus.OPEN,
      stripeSessionId: null,
      clearingDocNumber: null,
      createdAt: updatedAt,
      updatedAt,
    });

    sessionsCreateMock.mockResolvedValue({
      id: 'cs_test_session_001',
      url: 'https://checkout.stripe.com/c/pay/cs_test_session_001',
    });

    prismaMock.invoice.update.mockResolvedValue({
      id: 'inv_open_1',
      status: InvoiceStatus.PENDING_PAYMENT,
      stripeSessionId: 'cs_test_session_001',
    });

    const result = await service.createPaymentSession('inv_open_1');

    expect(result).toEqual({
      checkoutUrl: 'https://checkout.stripe.com/c/pay/cs_test_session_001',
      sessionId: 'cs_test_session_001',
      invoiceNumber: 'INV-2026-0001',
    });

    expect(sessionsCreateMock).toHaveBeenCalledTimes(1);
    const [params, options] = sessionsCreateMock.mock.calls[0] as [
      Record<string, unknown>,
      { idempotencyKey?: string },
    ];
    expect(params).not.toHaveProperty('payment_method_types');
    expect(params.mode).toBe('payment');
    expect(params.client_reference_id).toBe('inv_open_1');
    expect(params.metadata).toMatchObject({
      invoiceId: 'inv_open_1',
      invoiceNumber: 'INV-2026-0001',
      customerCode: 'CUST-100042',
    });
    expect(options.idempotencyKey).toContain('inv_open_1');

    expect(prismaMock.invoice.update).toHaveBeenCalledWith({
      where: { id: 'inv_open_1' },
      data: {
        status: InvoiceStatus.PENDING_PAYMENT,
        stripeSessionId: 'cs_test_session_001',
      },
    });

    expect(integrationLogMock.recordLog).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: IntegrationDirection.OUTBOUND,
        referenceNumber: 'INV-2026-0001',
        httpStatus: 200,
      }),
    );
  });

  it('permits creating a new payment session for an EXPIRED invoice', async () => {
    const updatedAt = new Date('2026-11-26T12:05:00.000Z');
    prismaMock.invoice.findUnique.mockResolvedValue({
      id: 'inv_exp_1',
      invoiceNumber: 'INV-2026-0002',
      customerName: 'Nordic Precision Logistics GmbH',
      customerCode: 'CUST-100088',
      amountCents: 48900,
      currency: 'usd',
      status: InvoiceStatus.EXPIRED,
      stripeSessionId: 'cs_test_old',
      clearingDocNumber: null,
      createdAt: updatedAt,
      updatedAt,
    });

    sessionsCreateMock.mockResolvedValue({
      id: 'cs_test_session_retry',
      url: 'https://checkout.stripe.com/c/pay/cs_test_session_retry',
    });

    prismaMock.invoice.update.mockResolvedValue({
      id: 'inv_exp_1',
      status: InvoiceStatus.PENDING_PAYMENT,
      stripeSessionId: 'cs_test_session_retry',
    });

    const result = await service.createPaymentSession('inv_exp_1');
    expect(result.sessionId).toBe('cs_test_session_retry');
  });

  it('throws NotFoundException when invoice does not exist', async () => {
    prismaMock.invoice.findUnique.mockResolvedValue(null);

    await expect(service.createPaymentSession('nonexistent')).rejects.toThrow(
      NotFoundException,
    );
    expect(sessionsCreateMock).not.toHaveBeenCalled();
  });

  it('rejects PAID or PENDING_PAYMENT invoices with an HTTP 4xx exception', async () => {
    prismaMock.invoice.findUnique.mockResolvedValue({
      id: 'inv_paid',
      invoiceNumber: 'INV-2026-0003',
      status: InvoiceStatus.PAID,
      updatedAt: new Date(),
    });

    await expect(service.createPaymentSession('inv_paid')).rejects.toThrow(
      HttpException,
    );
    expect(sessionsCreateMock).not.toHaveBeenCalled();
  });

  it('logs OUTBOUND error details when Stripe API fails', async () => {
    prismaMock.invoice.findUnique.mockResolvedValue({
      id: 'inv_err',
      invoiceNumber: 'INV-2026-0004',
      customerName: 'Acme Corp',
      customerCode: 'CUST-1',
      amountCents: 5000,
      currency: 'usd',
      status: InvoiceStatus.OPEN,
      updatedAt: new Date('2026-11-26T12:10:00.000Z'),
    });

    const stripeError = Object.assign(new Error('Stripe API unavailable'), {
      statusCode: 502,
    });
    sessionsCreateMock.mockRejectedValue(stripeError);

    await expect(service.createPaymentSession('inv_err')).rejects.toThrow();
    expect(integrationLogMock.recordLog).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: IntegrationDirection.OUTBOUND,
        referenceNumber: 'INV-2026-0004',
        errorMessage: expect.stringContaining('Stripe API unavailable'),
      }),
    );
  });
});
