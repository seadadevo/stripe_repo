import {
  Controller,
  Headers,
  HttpCode,
  HttpStatus,
  Post,
  RawBodyRequest,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { WebhookAckResponse } from '../common/contracts';
import { StripeWebhookService } from './stripe-webhook.service';

/**
 * SAP_MAPPING: SAP NetWeaver SICF Inbound HTTP Service Node (`/sap/bc/stripe/webhook`).
 * Receives raw unparsed HTTP request bodies and `Stripe-Signature` headers for HMAC verification.
 */
@Controller('api/webhooks')
export class StripeWebhookController {
  constructor(private readonly stripeWebhookService: StripeWebhookService) {}

  /**
   * SAP_MAPPING: SICF POST Handler — forwards the untouched raw UTF-8 Buffer and `stripe-signature`
   * header to StripeWebhookService and returns HTTP 200 upon verified acknowledgement.
   */
  @Post('stripe')
  @HttpCode(HttpStatus.OK)
  async handleStripeWebhook(
    @Req() req: RawBodyRequest<Request>,
    @Headers('stripe-signature') signature?: string | string[],
  ): Promise<WebhookAckResponse> {
    const rawBody =
      req.rawBody ?? (Buffer.isBuffer(req.body) ? req.body : undefined);
    return this.stripeWebhookService.handleStripeWebhook(rawBody, signature);
  }
}
