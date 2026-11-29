import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { CreateInvoiceDto, InvoiceResponse } from '../common/contracts';
import {
  PrismaService,
  PrismaTransactionClient,
} from '../prisma/prisma.service';

/**
 * SAP_MAPPING: SAP SD/FI-AR Billing & Customer Open Item Service (VF01 / VF03 / FB70 / BSID & BSAD).
 * Manages sequential billing document creation using SNRO-style year number ranges and
 * retrieves customer invoice records ordered from newest to oldest.
 */
@Injectable()
export class InvoicesService {
  private static readonly MAX_NUMBER_RANGE_RETRIES = 3;

  constructor(private readonly prisma: PrismaService) {}

  /**
   * SAP_MAPPING: Transaction VF01 / FB70 (BAPI_FI_AR_INVOICE_CREATE) with SNRO Number Range 'INV-<YEAR>-XXXX'.
   * Auto-generates the next sequential invoiceNumber for the current year and persists an OPEN invoice.
   */
  async create(dto: CreateInvoiceDto): Promise<InvoiceResponse> {
    const customerName = dto.customerName.trim();
    const customerCode = dto.customerCode.trim();
    if (!customerName || !customerCode) {
      throw new BadRequestException(
        'customerName and customerCode must not be blank.',
      );
    }

    const currency = (dto.currency ?? 'usd').trim().toLowerCase();
    const year = new Date().getUTCFullYear();

    for (
      let attempt = 1;
      attempt <= InvoicesService.MAX_NUMBER_RANGE_RETRIES;
      attempt++
    ) {
      try {
        return await this.prisma.$transaction(async (tx) => {
          const invoiceNumber = await this.generateNextInvoiceNumber(tx, year);
          return tx.invoice.create({
            data: {
              invoiceNumber,
              customerName,
              customerCode,
              amountCents: dto.amountCents,
              currency,
              status: InvoiceStatus.OPEN,
            },
          });
        });
      } catch (error: unknown) {
        const isUniqueCollision =
          error instanceof Prisma.PrismaClientKnownRequestError &&
          error.code === 'P2002';
        if (
          !isUniqueCollision ||
          attempt === InvoicesService.MAX_NUMBER_RANGE_RETRIES
        ) {
          throw error;
        }
      }
    }

    throw new Error('Failed to allocate unique sequential invoice number.');
  }

  /**
   * SAP_MAPPING: Transaction VF03 / FBL5N (Customer Line Item Display across BSID/BSAD).
   * Returns all customer invoices ordered newest first.
   */
  async findAll(): Promise<InvoiceResponse[]> {
    return this.prisma.invoice.findMany({
      orderBy: [{ createdAt: 'desc' }, { invoiceNumber: 'desc' }],
    });
  }

  /**
   * SAP_MAPPING: Transaction VF03 (Display Single Billing / FI-AR Document Header by Key).
   * Throws NotFoundException when the requested invoice ID does not exist.
   */
  async findOne(id: string): Promise<InvoiceResponse> {
    const invoice = await this.prisma.invoice.findUnique({
      where: { id },
    });

    if (!invoice) {
      throw new NotFoundException(`Invoice with id "${id}" was not found.`);
    }

    return invoice;
  }

  /**
   * SAP_MAPPING: Function Module NUMBER_GET_NEXT (SNRO Billing Document Number Range per Fiscal Year).
   * Queries existing invoice numbers for the given year and returns the next zero-padded sequence.
   */
  private async generateNextInvoiceNumber(
    tx: PrismaTransactionClient,
    year: number,
  ): Promise<string> {
    const prefix = `INV-${year}-`;
    const existingInvoices = await tx.invoice.findMany({
      where: {
        invoiceNumber: {
          startsWith: prefix,
        },
      },
      select: {
        invoiceNumber: true,
      },
    });

    let maxSequence = 0;
    for (const row of existingInvoices) {
      const suffix = row.invoiceNumber.slice(prefix.length);
      if (/^\d+$/.test(suffix)) {
        const sequence = Number.parseInt(suffix, 10);
        if (sequence > maxSequence) {
          maxSequence = sequence;
        }
      }
    }

    const nextSequence = maxSequence + 1;
    return `${prefix}${String(nextSequence).padStart(4, '0')}`;
  }
}
