import { Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  PrismaClient,
  resolveAuthSessionTenant,
  withTenantTransaction
} from "@omnicommerce/database";

@Injectable()
export class AuthPrismaService
  extends PrismaClient
  implements OnModuleDestroy
{
  withTenant<T>(
    context: TenantContext,
    work: (transaction: Prisma.TransactionClient) => Promise<T>
  ): Promise<T> {
    return withTenantTransaction(this, context, work);
  }

  resolveAuthSessionTenant(sessionId: string): Promise<string | null> {
    return resolveAuthSessionTenant(this, sessionId);
  }

  async onModuleDestroy(): Promise<void> {
    await this.$disconnect();
  }
}
