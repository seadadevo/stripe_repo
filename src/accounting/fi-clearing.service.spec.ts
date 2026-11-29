import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { InvoiceStatus, PostingType } from '@prisma/client';
import { GL_ACCOUNTS } from '../common/contracts';
import {
  PrismaService,
  PrismaTransactionClient,
} from '../prisma/prisma.service';
import { FiClearingService } from './fi-clearing.service';

describe('FiClearingService', () => {
  let service: FiClearingService;
  let prismaMock: {
    clearingDocument: {
      findMany: jest.Mock;
    };
  };

  beforeEach(async () => {
    prismaMock = {
      clearingDocument: {
        findMany: jest.fn(),
      },
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        FiClearingService,
        {
          provide: PrismaService,
          useValue: prismaMock,
        },
      ],
    }).compile();

    service = module.get<FiClearingService>(FiClearingService);
  });

  describe('postPaymentClearing', () => {
    it('creates 1 ClearingDocument, 2 balanced JournalEntry rows, and marks invoice PAID', async () => {
      const year = new Date().getFullYear();
      const txMock = {
        invoice: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv_1',
            invoiceNumber: `INV-${year}-0001`,
            customerName: 'Acme Industrial Supply Corp.',
            customerCode: 'CUST-100042',
            amountCents: 125000,
            currency: 'usd',
            status: InvoiceStatus.PENDING_PAYMENT,
            stripeSessionId: 'cs_test_123',
            clearingDocNumber: null,
          }),
          update: jest.fn().mockResolvedValue({
            id: 'inv_1',
            invoiceNumber: `INV-${year}-0001`,
            customerName: 'Acme Industrial Supply Corp.',
            customerCode: 'CUST-100042',
            amountCents: 125000,
            currency: 'usd',
            status: InvoiceStatus.PAID,
            stripeSessionId: 'cs_test_123',
            clearingDocNumber: `CLR-${year}-0002`,
          }),
        },
        clearingDocument: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ clearingDocNumber: `CLR-${year}-0001` }]),
          create: jest.fn().mockResolvedValue({
            id: 'clr_2',
            clearingDocNumber: `CLR-${year}-0002`,
            invoiceId: 'inv_1',
            paymentProviderRef: 'pi_test_123',
            amountCents: 125000,
            clearedAt: new Date('2026-11-26T10:00:00.000Z'),
          }),
        },
        journalEntry: {
          create: jest
            .fn()
            .mockResolvedValueOnce({
              id: 'je_debit',
              clearingDocumentId: 'clr_2',
              glAccount: GL_ACCOUNTS.BANK_STRIPE,
              postingType: PostingType.DEBIT,
              amountCents: 125000,
              description: 'Debit bank clearing',
              createdAt: new Date('2026-11-26T10:00:00.000Z'),
            })
            .mockResolvedValueOnce({
              id: 'je_credit',
              clearingDocumentId: 'clr_2',
              glAccount: GL_ACCOUNTS.AR_CUSTOMER,
              postingType: PostingType.CREDIT,
              amountCents: 125000,
              description: 'Credit AR customer',
              createdAt: new Date('2026-11-26T10:00:00.000Z'),
            }),
        },
      };

      const result = await service.postPaymentClearing(
        txMock as unknown as PrismaTransactionClient,
        'inv_1',
        'pi_test_123',
        125000,
      );

      expect(result.clearingDocNumber).toBe(`CLR-${year}-0002`);
      expect(result.invoice?.status).toBe(InvoiceStatus.PAID);
      expect(result.journalEntries).toHaveLength(2);
      expect(result.journalEntries[0]).toMatchObject({
        glAccount: GL_ACCOUNTS.BANK_STRIPE,
        postingType: PostingType.DEBIT,
        amountCents: 125000,
      });
      expect(result.journalEntries[1]).toMatchObject({
        glAccount: GL_ACCOUNTS.AR_CUSTOMER,
        postingType: PostingType.CREDIT,
        amountCents: 125000,
      });

      expect(txMock.invoice.update).toHaveBeenCalledWith({
        where: { id: 'inv_1' },
        data: {
          status: InvoiceStatus.PAID,
          clearingDocNumber: `CLR-${year}-0002`,
        },
      });
      expect(txMock.clearingDocument.create).toHaveBeenCalledTimes(1);
      expect(txMock.journalEntry.create).toHaveBeenCalledTimes(2);
    });

    it('throws NotFoundException when invoice does not exist', async () => {
      const txMock = {
        invoice: {
          findUnique: jest.fn().mockResolvedValue(null),
        },
      };

      await expect(
        service.postPaymentClearing(
          txMock as unknown as PrismaTransactionClient,
          'missing_inv',
          'pi_test_123',
          1000,
        ),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when invoice is already PAID', async () => {
      const txMock = {
        invoice: {
          findUnique: jest.fn().mockResolvedValue({
            id: 'inv_paid',
            invoiceNumber: 'INV-2026-0001',
            status: InvoiceStatus.PAID,
            clearingDocNumber: 'CLR-2026-0001',
          }),
        },
      };

      await expect(
        service.postPaymentClearing(
          txMock as unknown as PrismaTransactionClient,
          'inv_paid',
          'pi_test_123',
          1000,
        ),
      ).rejects.toThrow(ConflictException);
    });

    it('throws BadRequestException for invalid clearing amountCents', async () => {
      const txMock = {};

      await expect(
        service.postPaymentClearing(
          txMock as unknown as PrismaTransactionClient,
          'inv_1',
          'pi_test_123',
          -50,
        ),
      ).rejects.toThrow(BadRequestException);
    });
  });

  describe('getLedger', () => {
    it('aggregates clearing documents and balanced G/L account totals', async () => {
      prismaMock.clearingDocument.findMany.mockResolvedValue([
        {
          id: 'clr_1',
          clearingDocNumber: 'CLR-2026-0001',
          invoiceId: 'inv_1',
          paymentProviderRef: 'pi_test_1',
          amountCents: 125000,
          clearedAt: new Date('2026-11-26T10:00:00.000Z'),
          journalEntries: [
            {
              id: 'je_1',
              clearingDocumentId: 'clr_1',
              glAccount: GL_ACCOUNTS.BANK_STRIPE,
              postingType: PostingType.DEBIT,
              amountCents: 125000,
              description: 'Debit Stripe Bank',
              createdAt: new Date('2026-11-26T10:00:00.000Z'),
            },
            {
              id: 'je_2',
              clearingDocumentId: 'clr_1',
              glAccount: GL_ACCOUNTS.AR_CUSTOMER,
              postingType: PostingType.CREDIT,
              amountCents: 125000,
              description: 'Credit AR Customer',
              createdAt: new Date('2026-11-26T10:00:00.000Z'),
            },
          ],
          invoice: {
            invoiceNumber: 'INV-2026-0001',
            customerName: 'Acme Industrial Supply Corp.',
            customerCode: 'CUST-100042',
            currency: 'usd',
            status: InvoiceStatus.PAID,
          },
        },
      ]);

      const ledger = await service.getLedger();

      expect(ledger.documentCount).toBe(1);
      expect(ledger.totalClearedCents).toBe(125000);
      expect(ledger.accountBalances).toEqual([
        {
          glAccount: GL_ACCOUNTS.BANK_STRIPE,
          totalDebitCents: 125000,
          totalCreditCents: 0,
          netBalanceCents: 125000,
        },
        {
          glAccount: GL_ACCOUNTS.AR_CUSTOMER,
          totalDebitCents: 0,
          totalCreditCents: 125000,
          netBalanceCents: -125000,
        },
      ]);
    });
  });
});
