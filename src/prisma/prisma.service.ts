import { Injectable, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Prisma, PrismaClient } from '@prisma/client';

/**
 * SAP_MAPPING: SAP LUW (Logical Unit of Work) Database Transaction Handle (DB_COMMIT / DB_ROLLBACK).
 * Passed to service methods participating in an atomic interactive Prisma `$transaction`.
 */
export type PrismaTransactionClient = Prisma.TransactionClient;

/**
 * SAP_MAPPING: SAP OpenSQL Database Interface / ABAP Persistence Layer (CL_SQL_CONNECTION).
 * Manages the shared PrismaClient connection pool and lifecycle hooks across all NestJS modules.
 */
@Injectable()
export class PrismaService
  extends PrismaClient
  implements OnModuleInit, OnModuleDestroy
{
  /**
   * SAP_MAPPING: OpenSQL Connection Initialization during Application Server Startup.
   */
  async onModuleInit(): Promise<void> {
    await this.$connect();
  }

  /**
   * SAP_MAPPING: Graceful Database Connection Teardown during AS ABAP Shutdown.
   */
  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
