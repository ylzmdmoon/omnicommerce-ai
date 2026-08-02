import { describe, expect, it } from "vitest";

import {
  activateOpportunityHypothesisSchema,
  concludeOpportunityHypothesisSchema,
  createAIOpportunityCandidateSchema,
  createHumanOpportunityCandidateSchema,
  createOpportunityAssessmentSchema,
  opportunitySupportReferenceSchema
} from "./opportunity.schemas.js";

const support = {
  sourceType: "MARKET_OBSERVATION" as const,
  sourceId: "3c2a571c-b2c5-4cf5-a760-b21123348c63",
  sourceVersion: 1,
  relation: "SUPPORTS" as const
};

const candidate = {
  marketId: "0e9428ea-d11f-4b1c-ab7d-0f20479a0266",
  proposedOwnerMemberId: "d80c8db9-d4a3-43e7-a8bc-58434d496e27",
  title: "  Synthetic opportunity  ",
  hypothesisStatement:
    "Customers will prefer the synthetic and verifiable proposal.",
  falsificationCriteria:
    "The proposal is refuted when qualified assessment finds no demand.",
  proposedSupportLinks: [support]
};

describe("CW-004E-C Opportunity request schemas", () => {
  it("normalizes Candidate text and rejects client-owned lifecycle fields", () => {
    expect(createHumanOpportunityCandidateSchema.parse(candidate).title).toBe(
      "Synthetic opportunity"
    );
    for (const field of [
      "organizationId",
      "tenantId",
      "actorId",
      "sourceType",
      "aiOutputCandidateId",
      "status",
      "rowVersion",
      "reviewedAt"
    ]) {
      expect(
        createHumanOpportunityCandidateSchema.safeParse({
          ...candidate,
          [field]: "forbidden"
        }).success
      ).toBe(false);
    }
  });

  it("requires SUPPORTS and rejects duplicate or malformed support references", () => {
    expect(
      createHumanOpportunityCandidateSchema.safeParse({
        ...candidate,
        proposedSupportLinks: [{ ...support, relation: "CONTEXT_ONLY" }]
      }).success
    ).toBe(false);
    expect(
      createHumanOpportunityCandidateSchema.safeParse({
        ...candidate,
        proposedSupportLinks: [support, support]
      }).success
    ).toBe(false);
    expect(
      opportunitySupportReferenceSchema.safeParse({
        ...support,
        sourceVersion: 0
      }).success
    ).toBe(false);
  });

  it("locks the AI request to one server-owned candidate identifier", () => {
    expect(
      createAIOpportunityCandidateSchema.safeParse({
        aiOutputCandidateId: support.sourceId
      }).success
    ).toBe(true);
    expect(
      createAIOpportunityCandidateSchema.safeParse({
        aiOutputCandidateId: support.sourceId,
        title: "Client override"
      }).success
    ).toBe(false);
  });

  it("validates explicit independent Assessment scores", () => {
    const valid = {
      potentialScore: 0,
      evidenceConfidenceScore: 50,
      executionRiskScore: 100,
      complianceBlocked: false,
      commercialThresholdMet: true,
      summary: "  Human assessment  "
    };
    expect(createOpportunityAssessmentSchema.parse(valid).summary).toBe(
      "Human assessment"
    );
    expect(
      createOpportunityAssessmentSchema.safeParse({
        ...valid,
        executionRiskScore: 101
      }).success
    ).toBe(false);
    expect(
      createOpportunityAssessmentSchema.safeParse({
        ...valid,
        aggregateScore: 50
      }).success
    ).toBe(false);
  });

  it("keeps activation and conclusion decisions strict and human-explicit", () => {
    const decision = {
      assessmentId: support.sourceId,
      reason: "Human decision."
    };
    expect(activateOpportunityHypothesisSchema.safeParse(decision).success).toBe(
      true
    );
    expect(
      activateOpportunityHypothesisSchema.parse({
        ...decision,
        reason: "  Ｈｕｍａｎ decision.  "
      }).reason
    ).toBe("Human decision.");
    expect(
      concludeOpportunityHypothesisSchema.safeParse({
        ...decision,
        outcome: "INCONCLUSIVE"
      }).success
    ).toBe(true);
    expect(
      concludeOpportunityHypothesisSchema.safeParse({
        ...decision,
        outcome: "AUTO_APPROVED"
      }).success
    ).toBe(false);
  });
});
