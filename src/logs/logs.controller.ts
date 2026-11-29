import { BadRequestException, Controller, Get, Query } from '@nestjs/common';
import { IntegrationDirection } from '@prisma/client';
import { Transform } from 'class-transformer';
import { IsEnum, IsOptional } from 'class-validator';
import { IntegrationLogResponse } from '../common/contracts';
import { IntegrationLogService } from '../logging/integration-log.service';

/**
 * SAP_MAPPING: DDIC Selection-Screen Structure for Transaction SLG1 / SRT_MONI Log Filter.
 */
export class GetLogsQueryDto {
  /** Optional interface direction filter (`OUTBOUND` for SM59, `INBOUND` for SICF). */
  @IsOptional()
  @Transform(({ value }: { value: unknown }) => {
    if (typeof value !== 'string') {
      return value;
    }
    const normalized = value.trim().toUpperCase();
    return normalized === '' ? undefined : normalized;
  })
  @IsEnum(IntegrationDirection, {
    message: 'direction must be either OUTBOUND or INBOUND',
  })
  direction?: IntegrationDirection;
}

/**
 * SAP_MAPPING: SAP Application Log & Web Service Monitor Endpoint (SLG1 / SRT_MONI).
 * Serves chronological outbound Stripe API and inbound webhook audit traces.
 */
@Controller('api/logs')
export class LogsController {
  constructor(private readonly integrationLogService: IntegrationLogService) {}

  /**
   * SAP_MAPPING: Transaction SLG1 / BAL_DB_SEARCH — returns recorded integration logs
   * optionally filtered by `?direction=OUTBOUND|INBOUND`.
   */
  @Get()
  async getLogs(
    @Query() query: GetLogsQueryDto = {},
  ): Promise<IntegrationLogResponse[]> {
    const direction = query.direction;
    if (
      direction !== undefined &&
      direction !== IntegrationDirection.OUTBOUND &&
      direction !== IntegrationDirection.INBOUND
    ) {
      throw new BadRequestException(
        'direction must be either OUTBOUND or INBOUND',
      );
    }

    return this.integrationLogService.findLogs(
      direction ? { direction } : undefined,
    );
  }
}
