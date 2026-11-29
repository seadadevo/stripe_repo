import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceStatus, PostingType } from '@prisma/client';
import {
  ClearingDocumentWithEntries,
  GL_ACCOUNTS,
  GlAccountBalance,
  LedgerResponse,
} from '../common/contracts';
import {
  PrismaService,
  PrismaTransactionClient,
} from '../prisma/prisma.service';

/**
 * SAP_MAPPING: SAP FI-AR Payment Clearing & Universal Journal Posting Engine
 * (BAPI_ACC_DOCUMENT_POST / BAPI_TRANSACTION_COMMIT / F-28 / ACDOCA / BKPF / BSEG).
 * Executes atomic double-entry clearing postings and reads general ledger balances.
 */
@Injectable()
export class FiClearingService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * SAP_MAPPING: BAPI_ACC_DOCUMENT_POST + F-28 Incoming Payment Clearing inside an atomic SAP LUW (tx).
   * Posts BKPF ClearingDocument (`CLR-YYYY-XXXX`), updates BSID->BSAD Invoice status to PAID,
   * and writes 2 balanced BSEG/ACDOCA JournalEntry lines (Debit 101000-BANK-STRIPE, Credit 120000-AR-CUSTOMER).
   */
  async postPaymentClearing(
    tx: PrismaTransactionClient,
    invoiceId: string,
    providerRef: string,
    amountCents: number,
  ): Promise<ClearingDocumentWithEntries> {
    if (!Number.isInteger(amountCents) || amountCents < 0) {
      throw new BadRequestException(
        `Invalid clearing amountCents: ${String(amountCents)}`,
      );
    }

    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId },
    });

    if (!invoice) {
      throw new NotFoundException(
        `Invoice ${invoiceId} not found for FI payment clearing`,
      );
    }

    if (invoice.status === InvoiceStatus.PAID || invoice.clearingDocNumber) {
      throw new ConflictException(
        `Invoice ${invoice.invoiceNumber} is already cleared (${invoice.clearingDocNumber ?? InvoiceStatus.PAID})`,
      );
    }

    const clearingDocNumber = await this.generateNextClearingDocNumber(tx);

    const updatedInvoice = await tx.invoice.update({
      where: { id: invoice.id },
      data: {
        status: InvoiceStatus.PAID,
        clearingDocNumber,
      },
    });

    const clearingDoc = await tx.clearingDocument.create({
      data: {
        clearingDocNumber,
        invoiceId: invoice.id,
        paymentProviderRef: providerRef,
        amountCents,
      },
    });

    const debitEntry = await tx.journalEntry.create({
      data: {
        clearingDocumentId: clearingDoc.id,
        glAccount: GL_ACCOUNTS.BANK_STRIPE,
        postingType: PostingType.DEBIT,
        amountCents,
        description: `Stripe incoming payment clearing (${providerRef}) for ${updatedInvoice.invoiceNumber}`,
      },
    });

    const creditEntry = await tx.journalEntry.create({
      data: {
        clearingDocumentId: clearingDoc.id,
        glAccount: GL_ACCOUNTS.AR_CUSTOMER,
        postingType: PostingType.CREDIT,
        amountCents,
        description: `FI-AR customer receivable cleared (${updatedInvoice.customerCode}) for ${updatedInvoice.invoiceNumber}`,
      },
    });

    return {
      ...clearingDoc,
      journalEntries: [debitEntry, creditEntry],
      invoice: {
        invoiceNumber: updatedInvoice.invoiceNumber,
        customerName: updatedInvoice.customerName,
        customerCode: updatedInvoice.customerCode,
        currency: updatedInvoice.currency,
        status: updatedInvoice.status,
      },
    };
  }

  /**
   * SAP_MAPPING: FBL3N / FB03 / ACDOCA Universal Journal & Trial Balance Query.
   * Returns all BKPF ClearingDocuments with nested BSEG JournalEntries and G/L balances
   * for `101000-BANK-STRIPE` and `120000-AR-CUSTOMER`.
   */
  async getLedger(): Promise<LedgerResponse> {
    const clearingDocuments = await this.prisma.clearingDocument.findMany({
      include: {
        journalEntries: {
          orderBy: { createdAt: 'asc' },
        },
        invoice: {
          select: {
            invoiceNumber: true,
            customerName: true,
            customerCode: true,
            currency: true,
            status: true,
          },
        },
      },
      orderBy: { clearedAt: 'desc' },
    });

    const balanceMap = new Map<string, GlAccountBalance>([
      [
        GL_ACCOUNTS.BANK_STRIPE,
        {
          glAccount: GL_ACCOUNTS.BANK_STRIPE,
          totalDebitCents: 0,
          totalCreditCents: 0,
          netBalanceCents: 0,
        },
      ],
      [
        GL_ACCOUNTS.AR_CUSTOMER,
        {
          glAccount: GL_ACCOUNTS.AR_CUSTOMER,
          totalDebitCents: 0,
          totalCreditCents: 0,
          netBalanceCents: 0,
        },
      ],
    ]);

    let totalClearedCents = 0;

    for (const doc of clearingDocuments) {
      totalClearedCents += doc.amountCents;

      for (const entry of doc.journalEntries) {
        const balance = balanceMap.get(entry.glAccount) ?? {
          glAccount: entry.glAccount,
          totalDebitCents: 0,
          totalCreditCents: 0,
          netBalanceCents: 0,
        };

        if (entry.postingType === PostingType.DEBIT) {
          balance.totalDebitCents += entry.amountCents;
        } else {
          balance.totalCreditCents += entry.amountCents;
        }
        balance.netBalanceCents =
          balance.totalDebitCents - balance.totalCreditCents;

        balanceMap.set(entry.glAccount, balance);
      }
    }

    return {
      clearingDocuments,
      totalClearedCents,
      documentCount: clearingDocuments.length,
      accountBalances: Array.from(balanceMap.values()),
    };
  }

  /**
   * SAP_MAPPING: SNRO / NUMBER_GET_NEXT for FI Clearing Document Number Range Object `RF_BELEG` (`CLR-YYYY-XXXX`).
   */
  private async generateNextClearingDocNumber(
    tx: PrismaTransactionClient,
  ): Promise<string> {
    const year = new Date().getFullYear();
    const prefix = `CLR-${year}-`;

    const existingDocs = await tx.clearingDocument.findMany({
      where: {
        clearingDocNumber: {
          startsWith: prefix,
        },
      },
      select: {
        clearingDocNumber: true,
      },
    });

    let maxSequence = 0;
    for (const doc of existingDocs) {
      const suffix = doc.clearingDocNumber.slice(prefix.length);
      const parsed = Number.parseInt(suffix, 10);
      if (!Number.isNaN(parsed) && parsed > maxSequence) {
        maxSequence = parsed;
      }
    }

    const nextSequence = String(maxSequence + 1).padStart(4, '0');
    return `${prefix}${nextSequence}`;
  }
}
