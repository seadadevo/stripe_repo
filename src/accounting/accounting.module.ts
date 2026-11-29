import { Module } from '@nestjs/common';
import { AccountingController } from './accounting.controller';
import { FiClearingService } from './fi-clearing.service';

/**
 * SAP_MAPPING: SAP FI General Ledger & Clearing Package (FB01 / F-28 / ACDOCA).
 * Exports FiClearingService for transactional payment clearing inside WebhooksModule.
 */
@Module({
  controllers: [AccountingController],
  providers: [FiClearingService],
  exports: [FiClearingService],
})
export class AccountingModule {}
