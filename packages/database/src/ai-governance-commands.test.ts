import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import type { PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  AIGovernanceValidationError,
  createAIPromptVersion,
  createAITaskDefinition,
  transitionAIOutputCandidate
} from "./ai-governance-commands.js";

const prisma = {} as PrismaClient;
const tenant: TenantContext = {
  organizationId: randomUUID(),
  actorId: randomUUID(),
  correlationId: randomUUID()
};

describe("CW-004E-A.2.1 AI Governance Command validation", () => {
  it("rejects invalid normalized Task keys before database access", async () => {
    await expect(
      createAITaskDefinition(prisma, tenant, randomUUID(), {
        key: "contains whitespace",
        name: "Synthetic task",
        inputSchema: { type: "object" },
        outputSchema: { type: "object" },
        riskLevel: "LOW",
        allowedPurposes: ["UNIT_TEST"]
      })
    ).rejects.toBeInstanceOf(AIGovernanceValidationError);
  });

  it("rejects blank Prompt content before database access", async () => {
    await expect(
      createAIPromptVersion(prisma, tenant, randomUUID(), {
        taskDefinitionId: randomUUID(),
        templateContent: "   ",
        variableSchema: { type: "object" }
      })
    ).rejects.toBeInstanceOf(AIGovernanceValidationError);
  });

  it("rejects invalid Candidate expected versions before database access", async () => {
    await expect(
      transitionAIOutputCandidate(prisma, tenant, randomUUID(), {
        candidateId: randomUUID(),
        status: "REVIEW_REQUIRED",
        expectedVersion: 0
      })
    ).rejects.toBeInstanceOf(AIGovernanceValidationError);
  });

  it.each(["toString", "constructor", "UNKNOWN_STATUS"])(
    "rejects prototype or unknown Candidate status %s before database access",
    async (status) => {
      await expect(
        transitionAIOutputCandidate(prisma, tenant, randomUUID(), {
          candidateId: randomUUID(),
          status: status as never,
          expectedVersion: 1
        })
      ).rejects.toBeInstanceOf(AIGovernanceValidationError);
    }
  );
});
