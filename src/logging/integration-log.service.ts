import { Injectable } from '@nestjs/common';
import { IntegrationDirection } from '@prisma/client';
import {
  IntegrationLogResponse,
  RecordIntegrationLogInput,
} from '../common/contracts';
import { PrismaService } from '../prisma/prisma.service';

/**
 * SAP_MAPPING: SAP Application Log & Web Service Message Monitor Service (SLG1 / BAL_LOG_CREATE / SRT_MONI).
 * Records outbound Stripe API calls and inbound webhook traffic with safe JSON serialization.
 */
@Injectable()
export class IntegrationLogService {
  constructor(private readonly prisma: PrismaService) {}

  /**
   * SAP_MAPPING: Function Module BAL_LOG_MSG_ADD — persists one inbound or outbound interface trace record.
   */
  async recordLog(
    input: RecordIntegrationLogInput,
  ): Promise<IntegrationLogResponse> {
    return this.prisma.integrationLog.create({
      data: {
        direction: input.direction,
        endpoint: input.endpoint,
        referenceNumber: input.referenceNumber,
        httpStatus: input.httpStatus,
        requestPayload: this.serializePayload(input.requestPayload),
        responsePayload: this.serializePayload(input.responsePayload),
        errorMessage: input.errorMessage ?? null,
      },
    });
  }

  /**
   * SAP_MAPPING: Transaction SLG1 / BAL_DB_SEARCH — queries persisted interface logs optionally filtered by direction.
   */
  async findLogs(filters?: {
    direction?: IntegrationDirection;
  }): Promise<IntegrationLogResponse[]> {
    return this.prisma.integrationLog.findMany({
      where: filters?.direction ? { direction: filters.direction } : undefined,
      orderBy: { createdAt: 'desc' },
    });
  }

  /**
   * SAP_MAPPING: ABAP /UI2/CL_JSON=>SERIALIZE helper — converts arbitrary payloads to JSON strings without throwing.
   */
  private serializePayload(payload: unknown): string {
    if (payload === undefined) {
      return '{}';
    }
    if (typeof payload === 'string') {
      return payload;
    }
    try {
      const serialized = JSON.stringify(payload, (_key, value: unknown) =>
        typeof value === 'bigint' ? value.toString() : value,
      );
      return serialized ?? 'null';
    } catch {
      return String(payload);
    }
  }
}
