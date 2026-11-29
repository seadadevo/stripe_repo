import { Module } from '@nestjs/common';
import { StripeOutboundService } from './stripe-outbound.service';

/**
 * SAP_MAPPING: SAP Outbound Payment Gateway Module (SM59 / CL_HTTP_CLIENT Destination Adapter).
 * Encapsulates outbound Stripe Checkout Session calls and exports StripeOutboundService;
 * consumes global PrismaModule, StripeModule, LoggingModule, and ConfigModule.
 */
@Module({
  providers: [StripeOutboundService],
  exports: [StripeOutboundService],
})
export class PaymentGatewayModule {}
