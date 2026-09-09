import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  bootstrapIdentity,
  CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS,
  CW005A_BOOTSTRAP_TRANSACTION_TIMEOUT_MS,
  type BootstrapIdentityConfig
} from "./bootstrap-identity.js";

const CONFIG: BootstrapIdentityConfig = {
  databaseUrl: "postgresql://staging.invalid/cw005a",
  expectedDatabaseName: "cw005a",
  organizationKey: "bounded",
  organizationName: "CW005A bounded transaction",
  userEmail: "bounded@example.invalid",
  userDisplayName: "Bounded Operator",
  userPassword: "synthetic-test-password",
  roleKey: "cw005a.bounded.operator",
  roleName: "CW005A Bounded Operator"
};

describe("CW-005A-P2 remote bootstrap transaction budget", () => {
  it("uses the explicit bounded 5s maxWait and 20s timeout without changing the result schema", async () => {
    let transactionOptions: unknown;
    const prisma = {
      $queryRaw: () => Promise.resolve([{ databaseName: CONFIG.expectedDatabaseName }]),
      $transaction: (...arguments_: unknown[]) => {
        transactionOptions = arguments_[1];
        return Promise.resolve({
          organization: { id: "00000000-0000-5000-8000-000000000001" },
          user: { id: "00000000-0000-5000-8000-000000000002" },
          member: { id: "00000000-0000-5000-8000-000000000003" },
          role: { id: "00000000-0000-5000-8000-000000000004" }
        });
      }
    } as unknown as PrismaClient;

    await expect(bootstrapIdentity(prisma, CONFIG)).resolves.toEqual({
      organizationId: "00000000-0000-5000-8000-000000000001",
      organizationKey: CONFIG.organizationKey,
      userId: "00000000-0000-5000-8000-000000000002",
      userEmail: CONFIG.userEmail,
      memberId: "00000000-0000-5000-8000-000000000003",
      roleId: "00000000-0000-5000-8000-000000000004",
      permissionCount: 42,
      status: "CREATED_OR_REPLAYED"
    });
    expect(transactionOptions).toEqual({ maxWait: 5_000, timeout: 20_000 });
    expect(CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS).toBe(5_000);
    expect(CW005A_BOOTSTRAP_TRANSACTION_TIMEOUT_MS).toBe(20_000);
    expect(Number.isFinite(CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS)).toBe(true);
    expect(Number.isFinite(CW005A_BOOTSTRAP_TRANSACTION_TIMEOUT_MS)).toBe(true);
    expect(CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS).toBeGreaterThan(0);
    expect(CW005A_BOOTSTRAP_TRANSACTION_TIMEOUT_MS).toBeGreaterThan(CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS);
  });
});
