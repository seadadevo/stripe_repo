import { InvoiceStatus, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

/**
 * SAP_MAPPING: Initial SAP FI-AR Open Items Seed Program (RFBIKR00 / FB70 Test Data Loader).
 * Idempotently ensures three OPEN customer invoices exist for end-to-end payment clearing tests.
 */
async function main(): Promise<void> {
  const sampleInvoices = [
    {
      invoiceNumber: 'INV-2026-0001',
      customerName: 'Acme Industrial Supply Corp.',
      customerCode: 'CUST-100042',
      amountCents: 125000,
      currency: 'usd',
      status: InvoiceStatus.OPEN,
    },
    {
      invoiceNumber: 'INV-2026-0002',
      customerName: 'Nordic Precision Logistics GmbH',
      customerCode: 'CUST-100088',
      amountCents: 48900,
      currency: 'usd',
      status: InvoiceStatus.OPEN,
    },
    {
      invoiceNumber: 'INV-2026-0003',
      customerName: 'Meridian Aerospace Systems Ltd.',
      customerCode: 'CUST-100105',
      amountCents: 315000,
      currency: 'usd',
      status: InvoiceStatus.OPEN,
    },
  ];

  for (const invoice of sampleInvoices) {
    await prisma.invoice.upsert({
      where: { invoiceNumber: invoice.invoiceNumber },
      update: {},
      create: invoice,
    });
  }

  const openCount = await prisma.invoice.count({
    where: { status: InvoiceStatus.OPEN },
  });
  console.log(`Seed complete. Open invoices count: ${openCount}`);
}

main()
  .catch((error: unknown) => {
    console.error('Failed to seed database:', error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
