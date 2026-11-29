import { Module } from '@nestjs/common';
import { LogsController } from './logs.controller';

/**
 * SAP_MAPPING: SAP Basis Interface Monitoring Package (SLG1 / SRT_MONI UI Endpoint).
 * Consumes global IntegrationLogService from LoggingModule to expose HTTP query endpoints.
 */
@Module({
  controllers: [LogsController],
})
export class LogsModule {}
