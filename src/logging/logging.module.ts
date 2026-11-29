import { Global, Module } from '@nestjs/common';
import { IntegrationLogService } from './integration-log.service';

/**
 * SAP_MAPPING: Global Basis Cross-Application Logging Package (SLG0 / SLG1 Application Log Framework).
 * Marked @Global() so all payment, accounting, and webhook modules can record audit traces seamlessly.
 */
@Global()
@Module({
  providers: [IntegrationLogService],
  exports: [IntegrationLogService],
})
export class LoggingModule {}
