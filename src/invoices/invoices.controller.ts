import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import {
  CreateInvoiceDto,
  CreatePaymentSessionResponse,
  InitiatePaymentDto,
  InvoiceResponse,
} from '../common/contracts';
import { StripeOutboundService } from '../payment-gateway/stripe-outbound.service';
import { InvoicesService } from './invoices.service';

/**
 * SAP_MAPPING: SAP FI-AR / SD Billing REST Facade (VF01 Create, VF03 Display, SM59/CL_HTTP_CLIENT Pay).
 * Exposes customer invoice CRUD endpoints and triggers outbound Stripe Checkout Session initiation.
 */
@Controller('api/invoices')
export class InvoicesController {
  constructor(
    private readonly invoicesService: InvoicesService,
    private readonly stripeOutboundService: StripeOutboundService,
  ) {}

  /**
   * SAP_MAPPING: Transaction VF01 / FB70 — creates a new OPEN customer invoice with sequential numbering.
   */
  @Post()
  async create(@Body() dto: CreateInvoiceDto): Promise<InvoiceResponse> {
    return this.invoicesService.create(dto);
  }

  /**
   * SAP_MAPPING: Transaction VF03 / FBL5N — lists all FI-AR invoices ordered newest first.
   */
  @Get()
  async findAll(): Promise<InvoiceResponse[]> {
    return this.invoicesService.findAll();
  }

  /**
   * SAP_MAPPING: Transaction VF03 — retrieves a single customer invoice header by internal ID.
   */
  @Get(':id')
  async findOne(@Param('id') id: string): Promise<InvoiceResponse> {
    return this.invoicesService.findOne(id);
  }

  /**
   * SAP_MAPPING: Transaction VF03 + SM59/CL_HTTP_CLIENT Outbound Call — creates a Stripe Checkout
   * Session for an OPEN or EXPIRED invoice and transitions it to PENDING_PAYMENT.
   */
  @Post(':id/pay')
  async initiatePayment(
    @Param('id') id: string,
    @Body() dto?: InitiatePaymentDto,
  ): Promise<CreatePaymentSessionResponse> {
    return this.stripeOutboundService.createPaymentSession(id, dto?.returnUrl);
  }
}
