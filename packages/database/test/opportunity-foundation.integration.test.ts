import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  acceptOpportunityCandidate,
  activateMarket,
  activateOpportunityHypothesis,
  addOpportunitySupportLink,
  canonicalJsonHash,
  concludeOpportunityHypothesis,
  createAIOpportunityCandidate,
  type CreateHumanOpportunityCandidateInput,
  createHumanOpportunityCandidate,
  createMarket,
  createMarketObservation,
  createOpportunityAssessment,
  expireOpportunityCandidate,
  IdempotencyConflictError,
  markOpportunityHypothesisReady,
  OpportunityConflictError,
  OpportunityInvalidReferenceError,
  OpportunityStateConflictError,
  PrismaClient,
  publishMarketObservation,
  rejectOpportunityCandidate,
  retireOpportunityHypothesis,
  RLS_POLICY_ROLE,
  submitOpportunityCandidate,
  transitionAIOutputCandidate,
  withTenantTransaction
} from "@omnicommerce/database";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
let testDatabase: TemporaryPostgresDatabase;
let prisma: PrismaClient;
let countryId: string;

interface TenantFixture {
  organizationId: string;
  userId: string;
  memberId: string;
  context: TenantContext;
}

async function tenant(): Promise<TenantFixture> {
  const organizationId = randomUUID();
  const userId = randomUUID();
  await prisma.userAccount.create({ data: { id: userId, emailNormalized: `cw004ec-${userId}@example.invalid`, displayName: "CW-004E-C actor" } });
  await prisma.organization.create({ data: { id: organizationId, name: `CW-004E-C ${organizationId}` } });
  const member = await prisma.organizationMember.create({ data: { organizationId, userId } });
  return { organizationId, userId, memberId: member.id, context: { organizationId, actorId: userId, correlationId: randomUUID() } };
}

async function market(fixture: TenantFixture): Promise<string> {
  const created = await createMarket(prisma, fixture.context, randomUUID(), { key: `market.${randomUUID().replaceAll("-", "")}`, name: "Opportunity test market", countryId, currencyCode: "USD", locale: "en-US", timezone: "UTC" });
  await activateMarket(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 1 });
  return created.id;
}

async function publishedObservation(fixture: TenantFixture, marketId: string): Promise<string> {
  const created = await createMarketObservation(prisma, fixture.context, randomUUID(), {
    marketId,
    observationKey: `opportunity.${randomUUID().replaceAll("-", "")}`,
    sourceType: "SYNTHETIC_DATASET",
    sourceReference: `synthetic://cw004ec/${randomUUID()}`,
    sourceSnapshotHash: "d".repeat(64),
    metricKey: "market.synthetic.signal",
    metricValue: "42.00000000",
    unitCode: "INDEX",
    geographyScope: "COUNTRY",
    geographyCode: "ZZ",
    method: "Deterministic synthetic test fixture.",
    licenseType: "SYNTHETIC_TEST_ONLY",
    allowedUsage: { analysis: true },
    observedAt: "2026-08-02T00:00:00.000Z",
    collectedAt: "2026-08-02T01:00:00.000Z"
  });
  await publishMarketObservation(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 1 });
  return created.id;
}

function candidateInput(
  fixture: TenantFixture,
  marketId: string,
  observationId: string
): CreateHumanOpportunityCandidateInput {
  return {
    marketId,
    proposedOwnerMemberId: fixture.memberId,
    title: "Synthetic opportunity",
    hypothesisStatement: "Customers in this synthetic market will prefer a verifiable offer.",
    falsificationCriteria: "The opportunity is refuted if the controlled assessment finds no qualified demand.",
    proposedSupportLinks: [{ sourceType: "MARKET_OBSERVATION" as const, sourceId: observationId, sourceVersion: 1, relation: "SUPPORTS" as const }]
  };
}

async function acceptedHypothesis(fixture: TenantFixture): Promise<{ candidateId: string; hypothesisId: string }> {
  const marketId = await market(fixture);
  const observationId = await publishedObservation(fixture, marketId);
  const candidate = await createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), candidateInput(fixture, marketId, observationId));
  await submitOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: candidate.id, expectedVersion: 1 });
  const accepted = await acceptOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: candidate.id, expectedVersion: 2, reason: "Synthetic reviewer acceptance." });
  return { candidateId: candidate.id, hypothesisId: accepted.hypothesisId! };
}

async function kernelCounts(organizationId: string): Promise<number[]> {
  return Promise.all([
    prisma.auditEvent.count({ where: { organizationId } }),
    prisma.entityRevision.count({ where: { organizationId } }),
    prisma.outboxEvent.count({ where: { organizationId } }),
    prisma.idempotencyRecord.count({ where: { organizationId } })
  ]);
}

async function supportSnapshotHash(
  hypothesisId: string,
  hypothesisVersion: number,
  hypothesisStatus: string
): Promise<string> {
  const links = await prisma.opportunitySupportLink.findMany({
    where: { hypothesisId },
    include: {
      factRevision: { select: { status: true } },
      evidenceRevision: { select: { status: true } },
      marketObservation: { select: { status: true } }
    }
  });
  const supportLinks = links.map((link) => ({
    supportLinkId: link.id,
    sourceType: link.sourceType,
    sourceId: link.factRevisionId ?? link.evidenceRevisionId ?? link.marketObservationId ?? "",
    sourceVersion: link.sourceVersion,
    sourceStatus: link.factRevision?.status ?? link.evidenceRevision?.status ?? link.marketObservation?.status ?? "UNKNOWN",
    relation: link.relation
  })).sort((left, right) => `${left.sourceType}:${left.sourceId}:${left.relation}`.localeCompare(`${right.sourceType}:${right.sourceId}:${right.relation}`));
  return canonicalJsonHash({ hypothesisId, hypothesisVersion, hypothesisStatus, supportLinks });
}

beforeAll(async () => {
  testDatabase = await createTemporaryPostgresDatabase({ prefix: "cw004ec_db", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
  prisma = new PrismaClient({ datasourceUrl: testDatabase.databaseUrl });
  await prisma.$connect();
  countryId = (await prisma.country.create({ data: { alpha2: "ZZ", alpha3: "ZZZ", numericCode: "999", name: "Synthetic Country" } })).id;
}, 120_000);

afterAll(async () => {
  try { await prisma?.$disconnect(); } finally { await testDatabase?.drop(); }
}, 120_000);

describe("CW-004E-C Opportunity Foundation", () => {
  it("registers four dedicated permissions and forces tenant RLS on all four tables", async () => {
    const permissions = await prisma.permission.findMany({ where: { key: { startsWith: "opportunity:" } }, orderBy: { key: "asc" } });
    expect(permissions).toEqual([
      expect.objectContaining({ key: "opportunity:assess", description: "Create immutable Opportunity Assessments." }),
      expect.objectContaining({ key: "opportunity:manage", description: "Create and submit Opportunity Candidates, expire Candidates, prepare Hypotheses and add Support Links." }),
      expect.objectContaining({ key: "opportunity:review", description: "Accept or reject Opportunity Candidates and activate, conclude or retire Opportunity Hypotheses." }),
      expect.objectContaining({ key: "opportunity:view", description: "Read Opportunity Candidate, Hypothesis, Support Link and Assessment metadata." })
    ]);
    const states = await prisma.$queryRaw<Array<{ table: string; enabled: boolean; forced: boolean }>>`
      SELECT relname AS "table", relrowsecurity AS enabled, relforcerowsecurity AS forced
      FROM pg_class WHERE relname = ANY(ARRAY['opportunity_candidate','opportunity_hypothesis','opportunity_support_link','opportunity_assessment']) ORDER BY relname
    `;
    expect(states).toHaveLength(4);
    expect(states.every(({ enabled, forced }) => enabled && forced)).toBe(true);
    const migration = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260802000100_cw004e_opportunity_foundation/migration.sql", import.meta.url)), "utf8");
    expect(migration).toContain("WHERE \"permission_key\" = 'organization:view'");
    expect(migration).toContain("WHERE legacy.\"permission_key\" = 'governance:manage'");
    expect(migration).toContain("WHERE legacy.\"permission_key\" = 'review:decide'");
    expect(migration).not.toContain("permission_sync");
  });

  it("rejects missing, stale, version-mismatched and cross-tenant support without Kernel residue", async () => {
    const fixture = await tenant();
    const other = await tenant();
    const marketId = await market(fixture);
    const observationId = await publishedObservation(fixture, marketId);
    const otherMarketId = await market(other);
    const otherObservationId = await publishedObservation(other, otherMarketId);
    const input = candidateInput(fixture, marketId, observationId);
    const draft = await createMarketObservation(prisma, fixture.context, randomUUID(), {
      marketId,
      observationKey: `opportunity.draft.${randomUUID().replaceAll("-", "")}`,
      sourceType: "SYNTHETIC_DATASET",
      sourceReference: `synthetic://cw004ec/draft/${randomUUID()}`,
      sourceSnapshotHash: "c".repeat(64),
      metricKey: "market.synthetic.draft",
      metricValue: "1.00000000",
      unitCode: "INDEX",
      geographyScope: "COUNTRY",
      geographyCode: "ZZ",
      method: "Synthetic draft source.",
      licenseType: "SYNTHETIC_TEST_ONLY",
      allowedUsage: { analysis: true },
      observedAt: "2026-08-02T00:00:00.000Z",
      collectedAt: "2026-08-02T01:00:00.000Z"
    });
    const beforeFailures = await kernelCounts(fixture.organizationId);
    await expect(createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), {
      ...input,
      proposedSupportLinks: [{ ...input.proposedSupportLinks[0]!, relation: "CONTEXT_ONLY" }]
    })).rejects.toMatchObject({ code: "OPPORTUNITY_SUPPORT_REQUIRED" });
    await expect(createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), {
      ...input,
      proposedSupportLinks: [{ ...input.proposedSupportLinks[0]!, sourceVersion: 2 }]
    })).rejects.toMatchObject({ code: "OPPORTUNITY_SUPPORT_VERSION_MISMATCH" });
    await expect(createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), {
      ...input,
      proposedSupportLinks: [{ ...input.proposedSupportLinks[0]!, sourceId: otherObservationId }]
    })).rejects.toBeInstanceOf(OpportunityInvalidReferenceError);
    await expect(createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), {
      ...input,
      proposedSupportLinks: [{ ...input.proposedSupportLinks[0]!, sourceId: draft.id }]
    })).rejects.toMatchObject({ code: "OPPORTUNITY_SUPPORT_SOURCE_STALE" });
    expect(await kernelCounts(fixture.organizationId)).toEqual(beforeFailures);
  });

  it("creates a canonical Human Candidate atomically and replays without side effects", async () => {
    const fixture = await tenant();
    const marketId = await market(fixture);
    const observationId = await publishedObservation(fixture, marketId);
    const key = randomUUID();
    const input = candidateInput(fixture, marketId, observationId);
    const before = await kernelCounts(fixture.organizationId);
    const first = await createHumanOpportunityCandidate(prisma, fixture.context, key, input);
    const replay = await createHumanOpportunityCandidate(prisma, fixture.context, key, input);
    expect(replay).toEqual(first);
    const after = await kernelCounts(fixture.organizationId);
    expect(after.map((value, index) => value - before[index]!)).toEqual([1, 1, 1, 1]);
    await expect(createHumanOpportunityCandidate(prisma, fixture.context, key, { ...input, title: "Changed" })).rejects.toBeInstanceOf(IdempotencyConflictError);
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: fixture.organizationId, eventType: "opportunity.candidate.created.v1" } });
    expect(Object.keys(event.payload as object).sort()).toEqual(["aggregateVersion", "candidateId", "domain", "marketId", "sourceType", "status"]);
    expect(JSON.stringify(event.payload)).not.toContain(input.hypothesisStatement);
  });

  it("enforces Candidate content immutability, no-delete and controlled status transitions", async () => {
    const fixture = await tenant();
    const marketId = await market(fixture);
    const observationId = await publishedObservation(fixture, marketId);
    const created = await createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), candidateInput(fixture, marketId, observationId));
    await expect(prisma.opportunityCandidate.update({ where: { id: created.id }, data: { title: "Tampered", rowVersion: { increment: 1 } } })).rejects.toThrow(/CW004EC_CANDIDATE_CONTENT_IMMUTABLE/u);
    await expect(prisma.opportunityCandidate.delete({ where: { id: created.id } })).rejects.toThrow(/CW004EC_CANDIDATE_DELETE_FORBIDDEN/u);
    await submitOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 1 });
    await rejectOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 2, reason: "Synthetic rejection." });
    await expect(submitOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 3 })).rejects.toBeInstanceOf(OpportunityStateConflictError);
    const expiring = await createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), candidateInput(fixture, marketId, observationId));
    await expect(expireOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: expiring.id, expectedVersion: 1, reason: "Synthetic expiry." })).resolves.toMatchObject({ status: "EXPIRED", aggregateVersion: 2 });
    expect(await prisma.opportunityHypothesis.count({ where: { candidateId: expiring.id } })).toBe(0);
  });

  it("accepts once, atomically creates one DRAFT Hypothesis and immutable initial Support", async () => {
    const fixture = await tenant();
    const { candidateId, hypothesisId } = await acceptedHypothesis(fixture);
    await expect(prisma.opportunityCandidate.findUniqueOrThrow({ where: { id: candidateId } })).resolves.toMatchObject({ status: "ACCEPTED", rowVersion: 3 });
    await expect(prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } })).resolves.toMatchObject({ status: "DRAFT", rowVersion: 1 });
    expect(await prisma.opportunitySupportLink.count({ where: { hypothesisId } })).toBe(1);
    const support = await prisma.opportunitySupportLink.findFirstOrThrow({ where: { hypothesisId } });
    await expect(prisma.opportunitySupportLink.update({ where: { id: support.id }, data: { sourceVersion: 2 } })).rejects.toThrow(/CW004EC_SUPPORT_UPDATE_FORBIDDEN/u);
    await expect(prisma.opportunitySupportLink.delete({ where: { id: support.id } })).rejects.toThrow(/CW004EC_SUPPORT_DELETE_FORBIDDEN/u);
    await expect(prisma.opportunityHypothesis.update({ where: { id: hypothesisId }, data: { title: "Tampered", rowVersion: { increment: 1 } } })).rejects.toThrow(/CW004EC_HYPOTHESIS_CONTENT_IMMUTABLE/u);
    await expect(prisma.opportunityHypothesis.delete({ where: { id: hypothesisId } })).rejects.toThrow(/CW004EC_HYPOTHESIS_DELETE_FORBIDDEN/u);
  });

  it("allows only one concurrent Candidate acceptance", async () => {
    const fixture = await tenant();
    const marketId = await market(fixture);
    const observationId = await publishedObservation(fixture, marketId);
    const candidate = await createHumanOpportunityCandidate(prisma, fixture.context, randomUUID(), candidateInput(fixture, marketId, observationId));
    await submitOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: candidate.id, expectedVersion: 1 });
    const results = await Promise.allSettled([
      acceptOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: candidate.id, expectedVersion: 2, reason: "Reviewer A" }),
      acceptOpportunityCandidate(prisma, fixture.context, randomUUID(), { id: candidate.id, expectedVersion: 2, reason: "Reviewer B" })
    ]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    expect(await prisma.opportunityHypothesis.count({ where: { candidateId: candidate.id } })).toBe(1);
  });

  it("adds a versioned Support Link once and rejects duplicates", async () => {
    const fixture = await tenant();
    const { hypothesisId } = await acceptedHypothesis(fixture);
    const hypothesis = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    const observationId = await publishedObservation(fixture, hypothesis.marketId);
    const support = { sourceType: "MARKET_OBSERVATION" as const, sourceId: observationId, sourceVersion: 1, relation: "CONTEXT_ONLY" as const };
    const key = randomUUID();
    const first = await addOpportunitySupportLink(prisma, fixture.context, key, { id: hypothesisId, expectedVersion: 1, support });
    expect(await addOpportunitySupportLink(prisma, fixture.context, key, { id: hypothesisId, expectedVersion: 1, support })).toEqual(first);
    await expect(addOpportunitySupportLink(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, support })).rejects.toBeInstanceOf(OpportunityConflictError);
    await expect(prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } })).resolves.toMatchObject({ rowVersion: 2, status: "DRAFT" });
  });

  it("allows Support version increments without changing lifecycle fields in DRAFT, READY and ACTIVE", async () => {
    const fixture = await tenant();
    const { hypothesisId } = await acceptedHypothesis(fixture);
    const draft = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    const draftObservation = await publishedObservation(fixture, draft.marketId);
    await addOpportunitySupportLink(prisma, fixture.context, randomUUID(), {
      id: hypothesisId,
      expectedVersion: 1,
      support: { sourceType: "MARKET_OBSERVATION", sourceId: draftObservation, sourceVersion: 1, relation: "CONTEXT_ONLY" }
    });
    await expect(prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } })).resolves.toMatchObject({
      status: "DRAFT",
      rowVersion: 2,
      activatedAt: null,
      activationReason: null,
      concludedAt: null,
      conclusionReason: null,
      retiredAt: null,
      retirementReason: null
    });

    await markOpportunityHypothesisReady(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2 });
    const readyObservation = await publishedObservation(fixture, draft.marketId);
    await addOpportunitySupportLink(prisma, fixture.context, randomUUID(), {
      id: hypothesisId,
      expectedVersion: 3,
      support: { sourceType: "MARKET_OBSERVATION", sourceId: readyObservation, sourceVersion: 1, relation: "CONTEXT_ONLY" }
    });
    await expect(prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } })).resolves.toMatchObject({
      status: "READY_FOR_ASSESSMENT",
      rowVersion: 4,
      activatedAt: null,
      activationReason: null,
      concludedAt: null,
      conclusionReason: null,
      retiredAt: null,
      retirementReason: null
    });

    const assessment = await createOpportunityAssessment(prisma, fixture.context, randomUUID(), {
      id: hypothesisId,
      expectedVersion: 4,
      potentialScore: 20,
      evidenceConfidenceScore: 30,
      executionRiskScore: 40,
      complianceBlocked: false,
      commercialThresholdMet: true,
      summary: "Synthetic support lifecycle assessment."
    });
    await activateOpportunityHypothesis(prisma, fixture.context, randomUUID(), {
      id: hypothesisId,
      expectedVersion: 4,
      assessmentId: assessment.id,
      reason: "Synthetic lifecycle activation."
    });
    const activeBefore = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    const activeObservation = await publishedObservation(fixture, draft.marketId);
    await addOpportunitySupportLink(prisma, fixture.context, randomUUID(), {
      id: hypothesisId,
      expectedVersion: 5,
      support: { sourceType: "MARKET_OBSERVATION", sourceId: activeObservation, sourceVersion: 1, relation: "CONTEXT_ONLY" }
    });
    const activeAfter = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    expect(activeAfter).toMatchObject({ status: "ACTIVE", rowVersion: 6, activationReason: "Synthetic lifecycle activation." });
    expect(activeAfter.activatedAt).toEqual(activeBefore.activatedAt);
    expect(activeAfter.concludedAt).toBeNull();
    expect(activeAfter.retiredAt).toBeNull();
  });

  it("prevents lifecycle timestamp and Reason forgery through runtime writes", async () => {
    const draftFixture = await tenant();
    const draft = await acceptedHypothesis(draftFixture);
    const forgedTime = new Date("2026-08-02T08:00:00.000Z");
    await expect(withTenantTransaction(prisma, draftFixture.context, (transaction) =>
      transaction.opportunityHypothesis.update({
        where: { id: draft.hypothesisId },
        data: {
          status: "RETIRED",
          rowVersion: { increment: 1 },
          activatedAt: forgedTime,
          activationReason: "Forged activation.",
          concludedAt: forgedTime,
          conclusionReason: "Forged conclusion.",
          retiredAt: forgedTime,
          retirementReason: "Synthetic retirement."
        }
      })
    )).rejects.toThrow(/CW004EC_HYPOTHESIS_STATE_CONFLICT/u);

    const activeFixture = await tenant();
    const active = await acceptedHypothesis(activeFixture);
    await markOpportunityHypothesisReady(prisma, activeFixture.context, randomUUID(), { id: active.hypothesisId, expectedVersion: 1 });
    const activationAssessment = await createOpportunityAssessment(prisma, activeFixture.context, randomUUID(), {
      id: active.hypothesisId,
      expectedVersion: 2,
      potentialScore: 10,
      evidenceConfidenceScore: 20,
      executionRiskScore: 30,
      complianceBlocked: false,
      commercialThresholdMet: true,
      summary: "Synthetic activation assessment."
    });
    await activateOpportunityHypothesis(prisma, activeFixture.context, randomUUID(), { id: active.hypothesisId, expectedVersion: 2, assessmentId: activationAssessment.id, reason: "Original activation." });
    const activeBefore = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: active.hypothesisId } });
    await expect(withTenantTransaction(prisma, activeFixture.context, (transaction) =>
      transaction.opportunityHypothesis.update({ where: { id: active.hypothesisId }, data: { activatedAt: forgedTime, rowVersion: { increment: 1 } } })
    )).rejects.toThrow(/CW004EC_HYPOTHESIS_STATE_CONFLICT/u);
    await expect(withTenantTransaction(prisma, activeFixture.context, (transaction) =>
      transaction.opportunityHypothesis.update({ where: { id: active.hypothesisId }, data: { activationReason: "Tampered activation.", rowVersion: { increment: 1 } } })
    )).rejects.toThrow(/CW004EC_HYPOTHESIS_STATE_CONFLICT/u);
    await retireOpportunityHypothesis(prisma, activeFixture.context, randomUUID(), { id: active.hypothesisId, expectedVersion: 3, reason: "Active retirement." });
    const activeRetired = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: active.hypothesisId } });
    expect(activeRetired.activatedAt).toEqual(activeBefore.activatedAt);
    expect(activeRetired.activationReason).toBe("Original activation.");
    expect(activeRetired.concludedAt).toBeNull();
    expect(activeRetired.conclusionReason).toBeNull();

    const concludedFixture = await tenant();
    const concluded = await acceptedHypothesis(concludedFixture);
    await markOpportunityHypothesisReady(prisma, concludedFixture.context, randomUUID(), { id: concluded.hypothesisId, expectedVersion: 1 });
    const readyAssessment = await createOpportunityAssessment(prisma, concludedFixture.context, randomUUID(), { id: concluded.hypothesisId, expectedVersion: 2, potentialScore: 10, evidenceConfidenceScore: 20, executionRiskScore: 30, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic ready assessment." });
    await activateOpportunityHypothesis(prisma, concludedFixture.context, randomUUID(), { id: concluded.hypothesisId, expectedVersion: 2, assessmentId: readyAssessment.id, reason: "Concluded activation." });
    const activeAssessment = await createOpportunityAssessment(prisma, concludedFixture.context, randomUUID(), { id: concluded.hypothesisId, expectedVersion: 3, potentialScore: 10, evidenceConfidenceScore: 20, executionRiskScore: 30, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic active assessment." });
    await concludeOpportunityHypothesis(prisma, concludedFixture.context, randomUUID(), { id: concluded.hypothesisId, expectedVersion: 3, assessmentId: activeAssessment.id, outcome: "SUPPORTED", reason: "Supported conclusion." });
    const supportedBefore = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: concluded.hypothesisId } });
    await retireOpportunityHypothesis(prisma, concludedFixture.context, randomUUID(), { id: concluded.hypothesisId, expectedVersion: 4, reason: "Supported retirement." });
    const supportedRetired = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: concluded.hypothesisId } });
    expect(supportedRetired.activatedAt).toEqual(supportedBefore.activatedAt);
    expect(supportedRetired.activationReason).toBe(supportedBefore.activationReason);
    expect(supportedRetired.concludedAt).toEqual(supportedBefore.concludedAt);
    expect(supportedRetired.conclusionReason).toBe(supportedBefore.conclusionReason);
  });

  it("normalizes and persists lifecycle Reasons while keeping governance summaries redacted", async () => {
    const fixture = await tenant();
    const { hypothesisId } = await acceptedHypothesis(fixture);
    await markOpportunityHypothesisReady(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 1 });
    const assessment = await createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 10, evidenceConfidenceScore: 20, executionRiskScore: 30, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic normalized assessment." });
    const activationKey = randomUUID();
    const first = await activateOpportunityHypothesis(prisma, fixture.context, activationKey, { id: hypothesisId, expectedVersion: 2, assessmentId: assessment.id, reason: "  Ｈｕｍａｎ activation  " });
    const replay = await activateOpportunityHypothesis(prisma, fixture.context, activationKey, { id: hypothesisId, expectedVersion: 2, assessmentId: assessment.id, reason: "Human activation" });
    expect(replay).toEqual(first);
    await expect(activateOpportunityHypothesis(prisma, fixture.context, activationKey, { id: hypothesisId, expectedVersion: 2, assessmentId: assessment.id, reason: "Different activation" })).rejects.toBeInstanceOf(IdempotencyConflictError);

    const activated = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    expect(activated.activationReason).toBe("Human activation");
    const supportHash = await supportSnapshotHash(hypothesisId, 3, "ACTIVE");
    const revision = await prisma.entityRevision.findUniqueOrThrow({ where: { organizationId_entityType_entityId_entityVersion: { organizationId: fixture.organizationId, entityType: "OPPORTUNITY_HYPOTHESIS", entityId: hypothesisId, entityVersion: 3 } } });
    const revisionInput = {
      candidateId: activated.candidateId,
      marketId: activated.marketId,
      segmentId: activated.segmentId,
      ownerMemberId: activated.ownerMemberId,
      title: activated.title,
      hypothesisStatement: activated.hypothesisStatement,
      falsificationCriteria: activated.falsificationCriteria,
      supportSnapshotHash: supportHash,
      status: "ACTIVE",
      aggregateVersion: 3,
      activationReason: "Human activation",
      conclusionReason: null,
      retirementReason: null
    };
    expect(revision.payloadHash).toBe(canonicalJsonHash(revisionInput));
    expect(revision.payloadHash).not.toBe(canonicalJsonHash({ ...revisionInput, activationReason: "Different activation" }));

    const activeAssessment = await createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 3, potentialScore: 10, evidenceConfidenceScore: 20, executionRiskScore: 30, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic conclusion assessment." });
    await concludeOpportunityHypothesis(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 3, assessmentId: activeAssessment.id, outcome: "INCONCLUSIVE", reason: "  Conclusion decision  " });
    const concluded = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    expect(concluded.conclusionReason).toBe("Conclusion decision");

    await retireOpportunityHypothesis(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 4, reason: "  Retirement decision  " });
    const retired = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } });
    expect(retired.retirementReason).toBe("Retirement decision");
    const [audits, revisions, events] = await Promise.all([
      prisma.auditEvent.findMany({ where: { organizationId: fixture.organizationId, resourceId: hypothesisId } }),
      prisma.entityRevision.findMany({ where: { organizationId: fixture.organizationId, entityId: hypothesisId } }),
      prisma.outboxEvent.findMany({ where: { organizationId: fixture.organizationId, aggregateId: hypothesisId } })
    ]);
    const governedSummaries = JSON.stringify({ audits: audits.map(({ summary }) => summary), revisions: revisions.map(({ changeSummary }) => changeSummary), events: events.map(({ payload }) => payload) });
    for (const reason of ["Human activation", "Conclusion decision", "Retirement decision"]) {
      expect(governedSummaries).not.toContain(reason);
    }
  });

  it("creates immutable Assessment history without changing Hypothesis version", async () => {
    const fixture = await tenant();
    const { hypothesisId } = await acceptedHypothesis(fixture);
    await markOpportunityHypothesisReady(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 1 });
    const results = await Promise.all([
      createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 80, evidenceConfidenceScore: 70, executionRiskScore: 30, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic assessment one." }),
      createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 20, evidenceConfidenceScore: 40, executionRiskScore: 90, complianceBlocked: true, commercialThresholdMet: false, summary: "Synthetic assessment two." })
    ]);
    expect(results.map(({ assessmentNo }) => assessmentNo).sort()).toEqual([1, 2]);
    await expect(prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } })).resolves.toMatchObject({ status: "READY_FOR_ASSESSMENT", rowVersion: 2 });
    const assessment = await prisma.opportunityAssessment.findUniqueOrThrow({ where: { id: results[0].id } });
    expect(JSON.stringify(assessment.supportSnapshot)).not.toContain("synthetic://");
    await expect(prisma.opportunityAssessment.update({ where: { id: assessment.id }, data: { summary: "Tampered" } })).rejects.toThrow(/CW004EC_ASSESSMENT_UPDATE_FORBIDDEN/u);
    await expect(prisma.opportunityAssessment.delete({ where: { id: assessment.id } })).rejects.toThrow(/CW004EC_ASSESSMENT_DELETE_FORBIDDEN/u);
  });

  it("requires a current unblocked Assessment for human activation and conclusion", async () => {
    const fixture = await tenant();
    const { hypothesisId } = await acceptedHypothesis(fixture);
    await markOpportunityHypothesisReady(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 1 });
    const blocked = await createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 100, evidenceConfidenceScore: 100, executionRiskScore: 0, complianceBlocked: true, commercialThresholdMet: true, summary: "Blocked despite high scores." });
    await expect(activateOpportunityHypothesis(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, assessmentId: blocked.id, reason: "Must remain blocked." })).rejects.toMatchObject({ code: "OPPORTUNITY_COMPLIANCE_BLOCKED" });
    const approved = await createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 1, evidenceConfidenceScore: 1, executionRiskScore: 99, complianceBlocked: false, commercialThresholdMet: true, summary: "Human reviewer may activate without score thresholds." });
    await activateOpportunityHypothesis(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 2, assessmentId: approved.id, reason: "Human activation decision." });
    const activeAssessment = await createOpportunityAssessment(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 3, potentialScore: 40, evidenceConfidenceScore: 50, executionRiskScore: 60, complianceBlocked: false, commercialThresholdMet: true, summary: "Current active-state assessment." });
    await concludeOpportunityHypothesis(prisma, fixture.context, randomUUID(), { id: hypothesisId, expectedVersion: 3, assessmentId: activeAssessment.id, outcome: "INCONCLUSIVE", reason: "Human conclusion." });
    await expect(prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: hypothesisId } })).resolves.toMatchObject({ status: "INCONCLUSIVE", rowVersion: 4 });
    const events = await prisma.outboxEvent.findMany({ where: { organizationId: fixture.organizationId, eventType: { startsWith: "opportunity." } }, orderBy: { occurredAt: "asc" } });
    const keys = new Map<string, string[]>([
      ["opportunity.candidate.created.v1", ["aggregateVersion", "candidateId", "domain", "marketId", "sourceType", "status"]],
      ["opportunity.candidate.status.changed.v1", ["aggregateVersion", "candidateId", "domain", "marketId", "sourceType", "status"]],
      ["opportunity.hypothesis.created.v1", ["aggregateVersion", "candidateId", "domain", "hypothesisId", "marketId", "status"]],
      ["opportunity.support.added.v1", ["aggregateVersion", "domain", "hypothesisId", "relation", "sourceId", "sourceType", "sourceVersion", "supportLinkId"]],
      ["opportunity.assessment.created.v1", ["aggregateVersion", "assessmentId", "assessmentNo", "domain", "hypothesisId", "hypothesisVersion"]],
      ["opportunity.hypothesis.status.changed.v1", ["aggregateVersion", "candidateId", "domain", "hypothesisId", "marketId", "status"]]
    ]);
    for (const [eventType, expectedKeys] of keys) {
      const matches = events.filter((event) => event.eventType === eventType);
      expect(matches.length).toBeGreaterThan(0);
      for (const event of matches) {
        expect(Object.keys(event.payload as object).sort()).toEqual(expectedKeys);
      }
    }
    const serialized = JSON.stringify(events.map(({ payload }) => payload));
    for (const secret of ["Customers in", "controlled assessment", "despite high scores", "Human activation decision", "synthetic://", "potentialScore"]) {
      expect(serialized).not.toContain(secret);
    }

    const retiredFixture = await tenant();
    const retired = await acceptedHypothesis(retiredFixture);
    await expect(retireOpportunityHypothesis(prisma, retiredFixture.context, randomUUID(), { id: retired.hypothesisId, expectedVersion: 1, reason: "Synthetic retirement." })).resolves.toMatchObject({ status: "RETIRED", aggregateVersion: 2 });
  });

  it("derives AI proposal content only from an ACCEPTED server-owned payload and prevents reuse", async () => {
    const fixture = await tenant();
    const marketId = await market(fixture);
    const observationId = await publishedObservation(fixture, marketId);
    const task = await prisma.aITaskDefinition.create({ data: { organizationId: fixture.organizationId, key: `opportunity.${randomUUID()}`, name: "Synthetic Opportunity Task", inputSchema: {}, outputSchema: {}, riskLevel: "MEDIUM", allowedPurposes: ["SYNTHETIC_TEST"] } });
    const prompt = await prisma.aIPromptVersion.create({ data: { organizationId: fixture.organizationId, taskDefinitionId: task.id, version: 1, templateContent: "Synthetic", templateHash: "e".repeat(64), variableSchema: {} } });
    const model = await prisma.aIModelRegistry.create({ data: { providerKey: `synthetic-${randomUUID()}`, modelKey: "synthetic", modelVersion: "1", displayName: "Synthetic", capabilities: {} } });
    const context = await prisma.aIContextSnapshot.create({ data: { organizationId: fixture.organizationId, sourceType: "MARKET", sourceId: marketId, snapshotHash: "f".repeat(64) } });
    const run = await prisma.aIRun.create({ data: { organizationId: fixture.organizationId, taskDefinitionId: task.id, promptVersionId: prompt.id, modelRegistryId: model.id, contextSnapshotId: context.id, correlationId: randomUUID() } });
    const proposal = candidateInput(fixture, marketId, observationId);
    const payload = {
      opportunityProposal: {
        marketId: proposal.marketId,
        segmentId: null,
        proposedOwnerMemberId: proposal.proposedOwnerMemberId,
        title: proposal.title,
        hypothesisStatement: proposal.hypothesisStatement,
        falsificationCriteria: proposal.falsificationCriteria,
        supportReferences: proposal.proposedSupportLinks.map((support) => ({
          sourceType: support.sourceType,
          sourceId: support.sourceId,
          sourceVersion: support.sourceVersion,
          relation: support.relation
        }))
      }
    };
    const ai = await prisma.aIOutputCandidate.create({ data: { organizationId: fixture.organizationId, runId: run.id, candidateType: "OPPORTUNITY_PROPOSAL", payload, payloadHash: "a".repeat(64) } });
    await transitionAIOutputCandidate(prisma, fixture.context, randomUUID(), { candidateId: ai.id, expectedVersion: 1, status: "REVIEW_REQUIRED" });
    await transitionAIOutputCandidate(prisma, fixture.context, randomUUID(), { candidateId: ai.id, expectedVersion: 2, status: "ACCEPTED" });
    const created = await createAIOpportunityCandidate(prisma, fixture.context, randomUUID(), { aiOutputCandidateId: ai.id });
    await expect(prisma.opportunityCandidate.findUniqueOrThrow({ where: { id: created.id } })).resolves.toMatchObject({ sourceType: "AI_GENERATED", title: "Synthetic opportunity", status: "PROPOSED" });
    await expect(createAIOpportunityCandidate(prisma, fixture.context, randomUUID(), { aiOutputCandidateId: ai.id })).rejects.toMatchObject({ code: "OPPORTUNITY_AI_OUTPUT_ALREADY_USED" });
  });

  it("blocks cross-tenant and no-context reads and writes on all four Opportunity tables", async () => {
    const fixtureA = await tenant();
    const fixtureB = await tenant();
    const { candidateId, hypothesisId } = await acceptedHypothesis(fixtureA);
    await markOpportunityHypothesisReady(prisma, fixtureA.context, randomUUID(), {
      id: hypothesisId,
      expectedVersion: 1
    });
    const assessment = await createOpportunityAssessment(
      prisma,
      fixtureA.context,
      randomUUID(),
      {
        id: hypothesisId,
        expectedVersion: 2,
        potentialScore: 10,
        evidenceConfidenceScore: 20,
        executionRiskScore: 30,
        complianceBlocked: false,
        commercialThresholdMet: true,
        summary: "Synthetic RLS assessment."
      }
    );
    const hypothesis = await prisma.opportunityHypothesis.findUniqueOrThrow({
      where: { id: hypothesisId }
    });
    const support = await prisma.opportunitySupportLink.findFirstOrThrow({
      where: { hypothesisId }
    });
    await withTenantTransaction(prisma, fixtureB.context, async (transaction) => {
      await expect(Promise.all([
        transaction.opportunityCandidate.findMany({ where: { id: candidateId } }),
        transaction.opportunityHypothesis.findMany({ where: { id: hypothesisId } }),
        transaction.opportunitySupportLink.findMany({ where: { id: support.id } }),
        transaction.opportunityAssessment.findMany({ where: { id: assessment.id } })
      ])).resolves.toEqual([[], [], [], []]);
      await expect(Promise.all([
        transaction.opportunityCandidate.updateMany({ where: { id: candidateId }, data: { rowVersion: { increment: 1 } } }),
        transaction.opportunityHypothesis.updateMany({ where: { id: hypothesisId }, data: { rowVersion: { increment: 1 } } }),
        transaction.opportunitySupportLink.updateMany({ where: { id: support.id }, data: { relation: "CONTEXT_ONLY" } }),
        transaction.opportunityAssessment.updateMany({ where: { id: assessment.id }, data: { summary: "Forged" } })
      ])).resolves.toEqual([
        { count: 0 }, { count: 0 }, { count: 0 }, { count: 0 }
      ]);
      await expect(transaction.opportunityCandidate.create({ data: { id: randomUUID(), organizationId: fixtureA.organizationId, marketId: hypothesis.marketId, sourceType: "HUMAN_PROPOSED", proposedOwnerMemberId: fixtureA.memberId, title: "Forged", hypothesisStatement: "This forged hypothesis statement is long enough to pass checks.", falsificationCriteria: "This forged falsification criterion is also long enough.", proposedSupportLinks: [] } })).rejects.toThrow();
    });

    const noContext = await prisma.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe(`SET LOCAL ROLE ${RLS_POLICY_ROLE}`);
      return Promise.all([
        transaction.opportunityCandidate.count({ where: { id: candidateId } }),
        transaction.opportunityHypothesis.count({ where: { id: hypothesisId } }),
        transaction.opportunitySupportLink.count({ where: { id: support.id } }),
        transaction.opportunityAssessment.count({ where: { id: assessment.id } })
      ]);
    });
    expect(noContext).toEqual([0, 0, 0, 0]);
  });
});
