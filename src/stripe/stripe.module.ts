import { Global, Module } from '@nestjs/common';
import { StripeClientService } from './stripe-client.service';

/**
 * SAP_MAPPING: Global Basis RFC / External Connectivity Package (SM59 Destination Group STRIPE).
 * Marked @Global() so Checkout, Webhook, and Health modules share one pinned StripeClientService.
 */
@Global()
@Module({
  providers: [StripeClientService],
  exports: [StripeClientService],
})
export class StripeModule {}
