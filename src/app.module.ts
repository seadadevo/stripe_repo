import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { ServeStaticModule } from '@nestjs/serve-static';
import { join } from 'path';
import { AccountingModule } from './accounting/accounting.module';
import { InvoiceModule } from './invoices/invoices.module';
import { LoggingModule } from './logging/logging.module';
import { LogsModule } from './logs/logs.module';
import { PaymentGatewayModule } from './payment-gateway/payment-gateway.module';
import { PrismaModule } from './prisma/prisma.module';
import { StripeModule } from './stripe/stripe.module';
import { WebhooksModule } from './webhooks/webhooks.module';

/**
 * SAP_MAPPING: Root SAP NetWeaver Application Composition Package (ZFI_STRIPE_MAIN).
 * Wires global configuration (TVARVC/ENV), OpenSQL persistence (PrismaModule),
 * SM59 Stripe destination (StripeModule), SLG1 audit logging (LoggingModule),
 * static SAP Fiori UI shell (ServeStaticModule), and all O2C/FI domain modules.
 */
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
    }),
    ServeStaticModule.forRoot({
      rootPath: join(process.cwd(), 'public'),
      exclude: ['/api/{*path}'],
    }),
    PrismaModule,
    StripeModule,
    LoggingModule,
    PaymentGatewayModule,
    InvoiceModule,
    AccountingModule,
    WebhooksModule,
    LogsModule,
  ],
})
export class AppModule {}
