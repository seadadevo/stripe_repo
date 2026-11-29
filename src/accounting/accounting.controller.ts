import { Controller, Get } from '@nestjs/common';
import { LedgerResponse } from '../common/contracts';
import { FiClearingService } from './fi-clearing.service';

/**
 * SAP_MAPPING: SAP FI General Ledger & Clearing Workbench OData/SICF Endpoint (FB03 / FBL3N / ACDOCA).
 * Exposes cleared BKPF/BSEG accounting documents and G/L trial balance summaries.
 */
@Controller('api/accounting')
export class AccountingController {
  constructor(private readonly fiClearingService: FiClearingService) {}

  /**
   * SAP_MAPPING: FBL3N / ACDOCA Ledger Read Handler — returns all clearing documents,
   * balanced debit/credit journal lines, and G/L balances for Stripe Bank and AR Customer.
   */
  @Get('ledger')
  async getLedger(): Promise<LedgerResponse> {
    return this.fiClearingService.getLedger();
  }
}
