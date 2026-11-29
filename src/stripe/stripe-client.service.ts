import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Stripe from 'stripe';

/**
 * SAP_MAPPING: Pinned External Interface Protocol Version Constant (SM59 HTTP Destination API Version).
 */
export const STRIPE_API_VERSION: Stripe.LatestApiVersion = '2026-11-18.endive';

/**
 * SAP_MAPPING: SAP Outbound HTTP Client Destination Wrapper (CL_HTTP_CLIENT / SM59 RFC Destination 'STRIPE_API').
 * Encapsulates an authenticated StripeClient instance pinned to the SDK's latest API version
 * and provides access to the webhook signing secret for SICF signature verification.
 */
@Injectable()
export class StripeClientService {
  private readonly client: Stripe;

  constructor(private readonly configService: ConfigService) {
    const secretKey = this.configService.get<string>('STRIPE_SECRET_KEY');
    if (!secretKey) {
      throw new Error(
        'Missing required environment configuration: STRIPE_SECRET_KEY',
      );
    }

    this.client = new Stripe(secretKey, {
      apiVersion: STRIPE_API_VERSION,
      typescript: true,
    });
  }

  /**
   * SAP_MAPPING: Returns the configured CL_HTTP_CLIENT instance bound to the Stripe API destination.
   */
  getClient(): Stripe {
    return this.client;
  }

  /**
   * SAP_MAPPING: Retrieves the SICF Inbound HMAC Signing Secret from Secure Storage (SSFA / STRUST).
   */
  getWebhookSecret(): string {
    const webhookSecret = this.configService.get<string>(
      'STRIPE_WEBHOOK_SECRET',
    );
    if (!webhookSecret) {
      throw new Error(
        'Missing required environment configuration: STRIPE_WEBHOOK_SECRET',
      );
    }
    return webhookSecret;
  }
}
