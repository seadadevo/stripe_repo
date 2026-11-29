import { InvoiceStatus } from '@prisma/client';
import { Transform } from 'class-transformer';
import {
  IsInt,
  IsNotEmpty,
  IsOptional,
  IsPositive,
  IsString,
  IsUrl,
  Length,
  MaxLength,
} from 'class-validator';

/**
 * SAP_MAPPING: DDIC Input Structure BAPI_FI_AR_INVOICE_CREATE for Customer Invoice Creation (FB70).
 * Validated by NestJS global ValidationPipe prior to persistence.
 */
export class CreateInvoiceDto {
  /** Customer legal entity name (SAP KNA1-NAME1). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(120)
  customerName!: string;

  /** Customer master account code (SAP KNA1-KUNNR). */
  @IsString()
  @IsNotEmpty()
  @MaxLength(40)
  customerCode!: string;

  /** Gross invoice amount in minor currency units / cents (SAP BSEG-WRBTR scaled to integer cents). */
  @IsInt()
  @IsPositive()
  amountCents!: number;

  /** ISO 4217 three-letter currency code (SAP BKPF-WAERS), defaults to 'usd'. */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) =>
    typeof value === 'string' ? value.trim().toLowerCase() : value,
  )
  @IsString()
  @Length(3, 3)
  currency?: string;
}

/**
 * SAP_MAPPING: DDIC Output Structure ZFI_AR_INVOICE_OUT representing an FI-AR Invoice Item (BSID/BSAD).
 */
export interface InvoiceResponse {
  id: string;
  invoiceNumber: string;
  customerName: string;
  customerCode: string;
  amountCents: number;
  currency: string;
  status: InvoiceStatus;
  stripeSessionId: string | null;
  clearingDocNumber: string | null;
  createdAt: Date;
  updatedAt: Date;
}

/**
 * SAP_MAPPING: DDIC Outbound Payment Request Structure ZFI_STRIPE_CHECKOUT_RES (SM59 / CL_HTTP_CLIENT Response).
 */
export interface CreatePaymentSessionResponse {
  checkoutUrl: string;
  sessionId: string;
  invoiceNumber: string;
}

/**
 * SAP_MAPPING: Optional DDIC Portal Return URL Override for Outbound Checkout Initiation.
 */
export class InitiatePaymentDto {
  /** Optional frontend origin URL to redirect back to after Stripe Checkout completes or cancels. */
  @IsOptional()
  @IsString()
  @IsUrl({ require_tld: false, protocols: ['http', 'https'], require_protocol: true })
  returnUrl?: string;
}
