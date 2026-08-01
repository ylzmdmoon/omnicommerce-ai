import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import { describe, expect, it } from "vitest";

import { AIGovernanceValidationError } from "./ai-governance-commands.js";
import { executeSyntheticAITask } from "./ai-synthetic-execution.js";

const tenant: TenantContext = {
  organizationId: randomUUID(),
  actorId: null,
  correlationId: randomUUID()
};

describe("CW-004E-A.4 synthetic command input boundary", () => {
  it.each(["pg_catalog", "BRAND; DROP TABLE", "toString", "constructor"])(
    "rejects unsupported sourceType %s before database access",
    async (sourceType) => {
      let databaseAccessed = false;
      const prisma = new Proxy({}, {
        get: (): never => {
          databaseAccessed = true;
          throw new Error("Database access must not occur for invalid sourceType.");
        }
      });

      await expect(
        executeSyntheticAITask(
          prisma as never,
          tenant,
          randomUUID(),
          {
            taskDefinitionId: randomUUID(),
            promptVersionId: randomUUID(),
            purpose: "SYNTHETIC_TEST",
            sourceType: sourceType as never,
            sourceId: randomUUID()
          }
        )
      ).rejects.toBeInstanceOf(AIGovernanceValidationError);
      expect(databaseAccessed).toBe(false);
    }
  );
});
