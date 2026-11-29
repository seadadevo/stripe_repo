import { IntegrationDirection } from '@prisma/client';

/**
 * SAP_MAPPING: DDIC Input Structure BAL_S_MSG for Application Interface Logging (SLG1 / BAL_LOG_MSG_ADD).
 */
export interface RecordIntegrationLogInput {
  direction: IntegrationDirection;
  endpoint: string;
  referenceNumber: string;
  httpStatus: number;
  requestPayload: unknown;
  responsePayload: unknown;
  errorMessage?: string | null;
}

/**
 * SAP_MAPPING: DDIC Output Structure ZBC_INT_LOG_ENTRY for SLG1 / SRT_MONI Interface Monitor View.
 */
export interface IntegrationLogResponse {
  id: string;
  direction: IntegrationDirection;
  endpoint: string;
  referenceNumber: string;
  httpStatus: number;
  requestPayload: string;
  responsePayload: string;
  errorMessage: string | null;
  createdAt: Date;
}
