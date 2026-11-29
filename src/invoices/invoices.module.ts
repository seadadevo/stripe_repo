import { Module } from '@nestjs/common';
import { PaymentGatewayModule } from '../payment-gateway/payment-gateway.module';
import { InvoicesController } from './invoices.controller';
import { InvoicesService } from './invoices.service';

/**
 * SAP_MAPPING: SAP SD/FI-AR Billing & Invoice Workbench Module (VF01 / VF03 Package).
 * Imports PaymentGatewayModule to bridge invoice payment initiation to SM59 outbound Stripe calls,
 * and exports InvoicesService for cross-module inspection.
 */
@Module({
  imports: [PaymentGatewayModule],
  controllers: [InvoicesController],
  providers: [InvoicesService],
  exports: [InvoicesService],
})
export class InvoiceModule {}
