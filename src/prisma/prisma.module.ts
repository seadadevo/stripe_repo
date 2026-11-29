import { Global, Module } from '@nestjs/common';
import { PrismaService } from './prisma.service';

/**
 * SAP_MAPPING: Global Basis Database Persistence Package (SDB / OpenSQL Runtime).
 * Marked @Global() so all FI-AR, Payment Clearing, Webhook, and Logging modules share one PrismaService.
 */
@Global()
@Module({
  providers: [PrismaService],
  exports: [PrismaService],
})
export class PrismaModule {}
