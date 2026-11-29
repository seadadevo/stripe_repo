import { InvoiceStatus, PostingType } from '@prisma/client';

/**
 * SAP_MAPPING: SAP FI Chart of Accounts G/L Master Constants (SKA1 / SKB1-SAKNR).
 * Used for double-entry clearing postings: Debit 101000-BANK-STRIPE, Credit 120000-AR-CUSTOMER.
 */
export const GL_ACCOUNTS = {
  BANK_STRIPE: '101000-BANK-STRIPE',
  AR_CUSTOMER: '120000-AR-CUSTOMER',
} as const;

/**
 * SAP_MAPPING: DDIC Domain Type for Allowed FI Clearing G/L Account Numbers (SAKNR).
 */
export type GlAccountCode = (typeof GL_ACCOUNTS)[keyof typeof GL_ACCOUNTS];

/**
 * SAP_MAPPING: DDIC Structure BAPIACHE09 / BSEG Line Item Representation (ACDOCA Entry).
 */
export interface JournalEntryResponse {
  id: string;
  clearingDocumentId: string;
  glAccount: string;
  postingType: PostingType;
  amountCents: number;
  description: string;
  createdAt: Date;
}

/**
 * SAP_MAPPING: DDIC Composite Structure ZFI_CLEARING_DOC_FULL (BKPF Header + BSEG Line Items).
 */
export interface ClearingDocumentWithEntries {
  id: string;
  clearingDocNumber: string;
  invoiceId: string;
  paymentProviderRef: string;
  amountCents: number;
  clearedAt: Date;
  journalEntries: JournalEntryResponse[];
  invoice?: {
    invoiceNumber: string;
    customerName: string;
    customerCode: string;
    currency: string;
    status: InvoiceStatus;
  };
}

/**
 * SAP_MAPPING: DDIC Summary Row for G/L Account Trial Balance (GLT0 / FAGLFLEXT).
 */
export interface GlAccountBalance {
  glAccount: string;
  totalDebitCents: number;
  totalCreditCents: number;
  netBalanceCents: number;
}

/**
 * SAP_MAPPING: DDIC Output Structure for FI General Ledger & Clearing Workbench View (FBL3N / FB03).
 */
export interface LedgerResponse {
  clearingDocuments: ClearingDocumentWithEntries[];
  totalClearedCents: number;
  documentCount: number;
  accountBalances: GlAccountBalance[];
}
