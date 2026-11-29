import { Module } from '@nestjs/common';
import { AccountingModule } from '../accounting/accounting.module';
import { StripeWebhookController } from './stripe-webhook.controller';
import { StripeWebhookService } from './stripe-webhook.service';

/**
 * SAP_MAPPING: SAP NetWeaver SICF Inbound Webhook & IDoc Processing Package.
 * Imports AccountingModule to invoke FiClearingService atomically on verified payment events.
 */
@Module({
  imports: [AccountingModule],
  controllers: [StripeWebhookController],
  providers: [StripeWebhookService],
  exports: [StripeWebhookService],
})
export class WebhooksModule {}
