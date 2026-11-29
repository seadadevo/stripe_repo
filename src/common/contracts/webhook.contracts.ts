import { WebhookEventStatus } from '@prisma/client';

/**
 * SAP_MAPPING: DDIC Inbound Interface Acknowledgement Structure (SICF / IDoc Return Status EDIDS).
 */
export interface WebhookAckResponse {
  received: boolean;
  eventId: string;
  eventType: string;
  status: WebhookEventStatus;
  duplicate?: boolean;
  clearingDocNumber?: string | null;
  message?: string;
}
