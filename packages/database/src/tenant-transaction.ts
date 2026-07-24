import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type PrismaClient
} from "@prisma/client";

import { RLS_POLICY_ROLE, TENANT_GUC } from "./rls-manifest.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

export interface TenantTransactionOptions {
  isolationLevel?: Prisma.TransactionIsolationLevel;
}

export async function withTenantTransaction<T>(
  prisma: PrismaClient,
  context: TenantContext,
  work: (transaction: Prisma.TransactionClient) => Promise<T>,
  options: TenantTransactionOptions = {}
): Promise<T> {
  if (!UUID_PATTERN.test(context.organizationId)) {
    throw new Error("Tenant context organizationId must be a UUID");
  }

  return prisma.$transaction(
    async (transaction) => {
      await transaction.$executeRawUnsafe(
        `SET LOCAL ROLE ${RLS_POLICY_ROLE}`
      );
      await transaction.$queryRaw`
        SELECT set_config(${TENANT_GUC}, ${context.organizationId}, true)
      `;
      return work(transaction);
    },
    {
      isolationLevel:
        options.isolationLevel ??
        Prisma.TransactionIsolationLevel.ReadCommitted
    }
  );
}

export async function resolveAuthSessionTenant(
  prisma: PrismaClient,
  sessionId: string
): Promise<string | null> {
  if (!UUID_PATTERN.test(sessionId)) {
    return null;
  }
  const rows = await prisma.$queryRaw<Array<{ organizationId: string }>>`
    SELECT platform_resolve_auth_session_tenant(${sessionId}::uuid)
      AS "organizationId"
  `;
  return rows[0]?.organizationId ?? null;
}
