import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  acceptCommerceAdapterRequest,
  acceptExperimentLearning,
  acceptOpportunityCandidate,
  activateMarket,
  activateOpportunityHypothesis,
  approveCommerceIntent,
  archiveCommerceIntent,
  canonicalJsonHash,
  completeCommerceAdapterRequest,
  completeExperiment,
  CommerceNotFoundError,
  createCommerceAdapterRequest,
  createCommerceIntent,
  createExperiment,
  createExperimentRun,
  createHumanOpportunityCandidate,
  createMarket,
  createMarketObservation,
  createOpportunityAssessment,
  IdempotencyConflictError,
  markCommerceAdapterRequestReady,
  markExperimentReady,
  markOpportunityHypothesisReady,
  mapCommerceDatabaseError,
  OptimisticConcurrencyError,
  PrismaClient,
  proposeExperimentLearning,
  publishMarketObservation,
  recordExperimentMeasurement,
  rejectCommerceAdapterRequest,
  rejectCommerceIntent,
  startExperiment,
  startExperimentRun,
  submitCommerceAdapterRequest,
  submitCommerceIntent,
  submitExperimentLearning,
  submitOpportunityCandidate,
  succeedExperimentRun,
  withTenantTransaction
} from "@omnicommerce/database";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import type { CreateCommerceIntentInput } from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
let database: TemporaryPostgresDatabase;
let prisma: PrismaClient;
let countryId: string;

interface Fixture { organizationId: string; userId: string; memberId: string; context: TenantContext; learningId: string; experimentId: string }

async function fixture(): Promise<Fixture> {
  const organizationId = randomUUID(); const userId = randomUUID();
  await prisma.userAccount.create({ data: { id: userId, emailNormalized: `cw004ee-${userId}@example.invalid`, displayName: "CW-004E-E actor" } });
  await prisma.organization.create({ data: { id: organizationId, name: `CW-004E-E ${organizationId}` } });
  const member = await prisma.organizationMember.create({ data: { organizationId, userId } });
  const context = { organizationId, actorId: userId, correlationId: randomUUID() };
  const market = await createMarket(prisma, context, randomUUID(), { key: `commerce.${randomUUID().replaceAll("-", "")}`, name: "Synthetic commerce market", countryId, currencyCode: "USD", locale: "en-US", timezone: "UTC" });
  await activateMarket(prisma, context, randomUUID(), { id: market.id, expectedVersion: 1 });
  const observation = await createMarketObservation(prisma, context, randomUUID(), { marketId: market.id, observationKey: `commerce.${randomUUID().replaceAll("-", "")}`, sourceType: "SYNTHETIC_DATASET", sourceReference: `synthetic://cw004ee/${randomUUID()}`, sourceSnapshotHash: "e".repeat(64), metricKey: "market.synthetic.signal", metricValue: "42", unitCode: "INDEX", geographyScope: "COUNTRY", geographyCode: "XZ", method: "Deterministic synthetic Commerce boundary fixture.", licenseType: "SYNTHETIC_TEST_ONLY", allowedUsage: { analysis: true }, observedAt: "2026-08-02T00:00:00.000Z", collectedAt: "2026-08-02T01:00:00.000Z" });
  await publishMarketObservation(prisma, context, randomUUID(), { id: observation.id, expectedVersion: 1 });
  const candidate = await createHumanOpportunityCandidate(prisma, context, randomUUID(), { marketId: market.id, proposedOwnerMemberId: member.id, title: "Synthetic commerce opportunity", hypothesisStatement: "Synthetic customers will exhibit a measurable and reproducible response.", falsificationCriteria: "The hypothesis is refuted when the controlled metric remains below threshold.", proposedSupportLinks: [{ sourceType: "MARKET_OBSERVATION", sourceId: observation.id, sourceVersion: 1, relation: "SUPPORTS" }] });
  await submitOpportunityCandidate(prisma, context, randomUUID(), { id: candidate.id, expectedVersion: 1 });
  const accepted = await acceptOpportunityCandidate(prisma, context, randomUUID(), { id: candidate.id, expectedVersion: 2, reason: "Synthetic acceptance." });
  const hypothesisId = accepted.hypothesisId!;
  await markOpportunityHypothesisReady(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 1 });
  const assessment = await createOpportunityAssessment(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 70, evidenceConfidenceScore: 70, executionRiskScore: 20, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic assessment." });
  await activateOpportunityHypothesis(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 2, assessmentId: assessment.id, reason: "Synthetic activation." });
  const experiment = await createExperiment(prisma, context, randomUUID(), { hypothesisId, expectedVersion: 3, ownerMemberId: member.id, title: "Synthetic governed experiment", objective: "Measure a deterministic synthetic commercial opportunity response.", method: "Execute a controlled synthetic procedure without external network access.", successCriteria: "The canonical synthetic metric reaches the declared threshold.", failureCriteria: "The canonical synthetic metric remains below the declared threshold.", measurementPlan: { metric: "conversion.rate", threshold: 0.2 } });
  await markExperimentReady(prisma, context, randomUUID(), { id: experiment.id, expectedVersion: 1 }); await startExperiment(prisma, context, randomUUID(), { id: experiment.id, expectedVersion: 2 });
  const run = await createExperimentRun(prisma, context, randomUUID(), { experimentId: experiment.id, expectedVersion: 3, operatorMemberId: member.id, executionContext: { mode: "synthetic" } });
  await startExperimentRun(prisma, context, randomUUID(), { id: run.id, expectedVersion: 1 });
  await recordExperimentMeasurement(prisma, context, randomUUID(), { runId: run.id, expectedVersion: 2, metricKey: "conversion.rate", metricLabel: "Conversion rate", value: { decimal: "0.25" }, unit: "ratio", observedAt: "2026-08-02T02:00:00.000Z" });
  await succeedExperimentRun(prisma, context, randomUUID(), { id: run.id, expectedVersion: 2 }); await completeExperiment(prisma, context, randomUUID(), { id: experiment.id, expectedVersion: 3 });
  const learning = await proposeExperimentLearning(prisma, context, randomUUID(), { experimentId: experiment.id, expectedVersion: 4, outcome: "SUPPORTS_HYPOTHESIS", statement: "The synthetic result supports the bounded opportunity hypothesis.", implication: "Proceed only through a human-governed Commerce boundary without automatic execution." });
  await submitExperimentLearning(prisma, context, randomUUID(), { id: learning.id, expectedVersion: 1 }); await acceptExperimentLearning(prisma, context, randomUUID(), { id: learning.id, expectedVersion: 2, reason: "Human-governed acceptance." });
  return { organizationId, userId, memberId: member.id, context, learningId: learning.id, experimentId: experiment.id };
}
function intentInput(value: Fixture): CreateCommerceIntentInput { return { sourceLearningId: value.learningId, expectedVersion: 3, ownerMemberId: value.memberId, title: "Synthetic commerce intent", description: "A governed intent that cannot execute any commercial operation.", intentType: "PRODUCT_DISCOVERY" }; }
async function approvedIntent(value: Fixture): Promise<string> { const intent = await createCommerceIntent(prisma, value.context, randomUUID(), intentInput(value)); await submitCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 1 }); await approveCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 2, reason: "Approved for future adapter evaluation only." }); return intent.id; }
async function kernelCounts(organizationId: string): Promise<number[]> { return Promise.all([prisma.auditEvent.count({ where: { organizationId } }), prisma.entityRevision.count({ where: { organizationId } }), prisma.outboxEvent.count({ where: { organizationId } }), prisma.idempotencyRecord.count({ where: { organizationId } })]); }

beforeAll(async () => { database = await createTemporaryPostgresDatabase({ prefix: "cw004ee_db", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) }); prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect(); countryId = (await prisma.country.create({ data: { alpha2: "XZ", alpha3: "XXZ", numericCode: "994", name: "Synthetic Commerce Country" } })).id; }, 120_000);
afterAll(async () => { try { await prisma?.$disconnect(); } finally { await database?.drop(); } }, 120_000);

describe("CW-004E-E Commerce Adapter Boundary", () => {
  it("installs the one migration, six permissions and forced RLS on both tables", async () => {
    expect(await prisma.permission.count({ where: { key: { in: ["commerce-intent:view", "commerce-intent:manage", "commerce-intent:review", "commerce-adapter:view", "commerce-adapter:manage", "commerce-adapter:review"] } } })).toBe(6);
    const rls = await prisma.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`SELECT relrowsecurity enabled, relforcerowsecurity forced FROM pg_class WHERE relname = ANY(ARRAY['commerce_intent','commerce_adapter_request'])`;
    expect(rls).toHaveLength(2); expect(rls.every(({ enabled, forced }) => enabled && forced)).toBe(true);
    const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260802000300_cw004e_commerce_adapter_boundary/migration.sql", import.meta.url)), "utf8");
    expect(sql).not.toContain("Migration一次性Snapshot"); expect(sql).not.toContain("permission_sync");
  });

  it("rejects direct Intent INSERT state, version and source bypasses without Kernel residue", async () => {
    const value = await fixture();
    const experiment = await prisma.experiment.findUniqueOrThrow({ where: { id: value.experimentId } });
    const pendingLearning = await prisma.experimentLearning.create({ data: { organizationId: value.organizationId, experimentId: value.experimentId, hypothesisId: experiment.hypothesisId, learningNo: 99, proposedByMemberId: value.memberId, outcome: "INCONCLUSIVE", statement: "This pending learning is not a valid Commerce Intent source.", implication: "The database must reject an unaccepted Learning source.", experimentSnapshot: { synthetic: true }, experimentSnapshotHash: "a".repeat(64) } });
    const otherExperiment = await createExperiment(prisma, value.context, randomUUID(), { hypothesisId: experiment.hypothesisId, expectedVersion: 3, ownerMemberId: value.memberId, title: "Second synthetic source experiment", objective: "Provide a distinct Experiment identity for direct database mismatch testing.", method: "Create a bounded synthetic record without external execution.", successCriteria: "The record remains isolated from the accepted Learning.", failureCriteria: "The source identities are incorrectly accepted as equivalent.", measurementPlan: { metric: "identity.match", threshold: 1 } });
    const otherTenant = await fixture();
    const beforeKernel = await kernelCounts(value.organizationId);
    const beforeIntents = await prisma.commerceIntent.count({ where: { organizationId: value.organizationId } });
    const base = { organizationId: value.organizationId, sourceLearningId: value.learningId, sourceExperimentId: value.experimentId, title: "Direct database Intent", description: "A synthetic direct write used only to prove database state-machine enforcement.", intentType: "OTHER" as const, ownerMemberId: value.memberId, snapshotHash: "f".repeat(64) };

    for (const status of ["PENDING_REVIEW", "APPROVED", "REJECTED", "ARCHIVED"] as const) {
      const reviewed = status === "PENDING_REVIEW" ? {} : { approvedByMemberId: value.memberId, approvalReason: "A forged direct review must not bypass the initial state." };
      await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceIntent.create({ data: { ...base, id: randomUUID(), status, ...reviewed } }))).rejects.toThrow(/CW004EE_INTENT_INITIAL_STATE_INVALID/u);
    }
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceIntent.create({ data: { ...base, id: randomUUID(), rowVersion: 2 } }))).rejects.toThrow(/CW004EE_INTENT_INITIAL_STATE_INVALID/u);
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceIntent.create({ data: { ...base, id: randomUUID(), sourceLearningId: pendingLearning.id } }))).rejects.toThrow(/CW004EE_LEARNING_NOT_ACCEPTED/u);
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceIntent.create({ data: { ...base, id: randomUUID(), sourceExperimentId: otherExperiment.id } }))).rejects.toThrow(/CW004EE_INTENT_SOURCE_INVALID/u);
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceIntent.create({ data: { ...base, id: randomUUID(), sourceLearningId: otherTenant.learningId, sourceExperimentId: otherTenant.experimentId } }))).rejects.toThrow(/CW004EE_INTENT_SOURCE_INVALID/u);

    expect(await prisma.commerceIntent.count({ where: { organizationId: value.organizationId } })).toBe(beforeIntents);
    expect(await kernelCounts(value.organizationId)).toEqual(beforeKernel);
    expect(mapCommerceDatabaseError(new Error("CW004EE_INTENT_INITIAL_STATE_INVALID"))).toMatchObject({ code: "COMMERCE_INTENT_INITIAL_STATE_INVALID" });
  });

  it("rejects direct Adapter INSERT state, version and parent bypasses without Kernel residue", async () => {
    const value = await fixture();
    const commerceIntentId = await approvedIntent(value);
    const unapproved = await createCommerceIntent(prisma, value.context, randomUUID(), { ...intentInput(value), title: "Unapproved direct parent" });
    const otherTenant = await fixture();
    const otherIntentId = await approvedIntent(otherTenant);
    const beforeKernel = await kernelCounts(value.organizationId);
    const beforeAdapters = await prisma.commerceAdapterRequest.count({ where: { organizationId: value.organizationId } });
    const base = { organizationId: value.organizationId, commerceIntentId, adapterType: "OTHER" as const, operationType: "synthetic.validate", requestSchema: { type: "object" }, requestedByMemberId: value.memberId };

    for (const status of ["READY", "SUBMITTED", "ACCEPTED", "REJECTED", "COMPLETED"] as const) {
      const reviewed = status === "READY" || status === "SUBMITTED" ? {} : { reviewedByMemberId: value.memberId, reviewReason: "A forged direct review must not bypass the initial state." };
      await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceAdapterRequest.create({ data: { ...base, id: randomUUID(), status, ...reviewed } }))).rejects.toThrow(/CW004EE_ADAPTER_INITIAL_STATE_INVALID/u);
    }
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceAdapterRequest.create({ data: { ...base, id: randomUUID(), rowVersion: 2 } }))).rejects.toThrow(/CW004EE_ADAPTER_INITIAL_STATE_INVALID/u);
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceAdapterRequest.create({ data: { ...base, id: randomUUID(), commerceIntentId: unapproved.id } }))).rejects.toThrow(/CW004EE_INTENT_NOT_APPROVED/u);
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceAdapterRequest.create({ data: { ...base, id: randomUUID(), commerceIntentId: otherIntentId } }))).rejects.toThrow(/CW004EE_ADAPTER_INTENT_INVALID/u);
    await expect(withTenantTransaction(prisma, value.context, async (tx) => tx.commerceAdapterRequest.create({ data: { ...base, id: randomUUID(), commerceIntentId: randomUUID() } }))).rejects.toThrow(/CW004EE_ADAPTER_INTENT_INVALID/u);

    expect(await prisma.commerceAdapterRequest.count({ where: { organizationId: value.organizationId } })).toBe(beforeAdapters);
    expect(await kernelCounts(value.organizationId)).toEqual(beforeKernel);
    expect(mapCommerceDatabaseError(new Error("CW004EE_ADAPTER_INITIAL_STATE_INVALID"))).toMatchObject({ code: "COMMERCE_ADAPTER_INITIAL_STATE_INVALID" });
  });

  it("creates an Intent only from an ACCEPTED Learning and freezes canonical source hashes", async () => {
    const value = await fixture(); const before = await kernelCounts(value.organizationId); const key = randomUUID();
    const first = await createCommerceIntent(prisma, value.context, key, { ...intentInput(value), title: "  Synthetic commerce intent  " });
    const replay = await createCommerceIntent(prisma, value.context, key, intentInput(value)); expect(replay).toEqual(first);
    const stored = await prisma.commerceIntent.findUniqueOrThrow({ where: { id: first.id } }); expect(stored).toMatchObject({ sourceLearningId: value.learningId, sourceExperimentId: value.experimentId, status: "PROPOSED", title: "Synthetic commerce intent" });
    const learning = await prisma.experimentLearning.findUniqueOrThrow({ where: { id: value.learningId } }); const experiment = await prisma.experiment.findUniqueOrThrow({ where: { id: value.experimentId } }); const revision = await prisma.entityRevision.findUniqueOrThrow({ where: { organizationId_entityType_entityId_entityVersion: { organizationId: value.organizationId, entityType: "EXPERIMENT_LEARNING", entityId: learning.id, entityVersion: learning.rowVersion } } });
    expect(stored.snapshotHash).toBe(canonicalJsonHash({ sourceLearningId: learning.id, learningVersion: learning.rowVersion, learningSnapshotHash: revision.payloadHash, sourceExperimentId: experiment.id, experimentVersion: experiment.rowVersion, experimentSnapshotHash: learning.experimentSnapshotHash })); expect((await kernelCounts(value.organizationId)).map((count, i) => count - before[i]!)).toEqual([1, 1, 1, 1]);
    const createdEvent = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: value.organizationId, aggregateId: first.id, eventType: "commerce.intent.created.v1" } }); expect(Object.keys(createdEvent.payload as object).sort()).toEqual(["aggregateVersion", "id", "snapshotHash", "status"]);
    await expect(createCommerceIntent(prisma, value.context, key, { ...intentInput(value), title: "Different" })).rejects.toBeInstanceOf(IdempotencyConflictError);
    const pending = await prisma.experimentLearning.create({ data: { organizationId: value.organizationId, experimentId: value.experimentId, hypothesisId: (await prisma.experiment.findUniqueOrThrow({ where: { id: value.experimentId } })).hypothesisId, learningNo: 99, proposedByMemberId: value.memberId, outcome: "INCONCLUSIVE", statement: "This synthetic pending learning cannot create a Commerce Intent.", implication: "The governance boundary must reject a non-accepted source learning.", experimentSnapshot: { synthetic: true }, experimentSnapshotHash: "a".repeat(64) } });
    await expect(createCommerceIntent(prisma, value.context, randomUUID(), { ...intentInput(value), sourceLearningId: pending.id, expectedVersion: 1 })).rejects.toMatchObject({ code: "COMMERCE_LEARNING_NOT_ACCEPTED" });
  });

  it("governs Intent review, immutable reasons, delete protection and concurrency", async () => {
    const value = await fixture(); const created = await createCommerceIntent(prisma, value.context, randomUUID(), intentInput(value)); await submitCommerceIntent(prisma, value.context, randomUUID(), { id: created.id, expectedVersion: 1 });
    const results = await Promise.allSettled([approveCommerceIntent(prisma, value.context, randomUUID(), { id: created.id, expectedVersion: 2, reason: "Human approval." }), rejectCommerceIntent(prisma, value.context, randomUUID(), { id: created.id, expectedVersion: 2, reason: "Human rejection." })]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
    const stored = await prisma.commerceIntent.findUniqueOrThrow({ where: { id: created.id } });
    await expect(prisma.commerceIntent.update({ where: { id: created.id }, data: { approvalReason: "Tampered", rowVersion: 4 } })).rejects.toThrow(/CW004EE_/u);
    await expect(prisma.commerceIntent.delete({ where: { id: created.id } })).rejects.toThrow(/CW004EE_INTENT_DELETE_FORBIDDEN/u);
    if (stored.status === "APPROVED") { await archiveCommerceIntent(prisma, value.context, randomUUID(), { id: created.id, expectedVersion: 3 }); }
  });

  it("runs only the Adapter approval-boundary lifecycle with replay and redacted events", async () => {
    const value = await fixture(); const commerceIntentId = await approvedIntent(value); const key = randomUUID();
    const input = { commerceIntentId, expectedVersion: 3, adapterType: "ERP" as const, operationType: "  Catalog.Validate  ", requestSchema: { required: ["syntheticId"], type: "object" } };
    const first = await createCommerceAdapterRequest(prisma, value.context, key, input); const replay = await createCommerceAdapterRequest(prisma, value.context, key, { ...input, operationType: "catalog.validate", requestSchema: { type: "object", required: ["syntheticId"] } }); expect(replay).toEqual(first);
    await markCommerceAdapterRequestReady(prisma, value.context, randomUUID(), { id: first.id, expectedVersion: 1 }); await submitCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: first.id, expectedVersion: 2 }); await acceptCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: first.id, expectedVersion: 3, reason: "Future adapter integration is permitted, but not executed." }); await completeCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: first.id, expectedVersion: 4 });
    const stored = await prisma.commerceAdapterRequest.findUniqueOrThrow({ where: { id: first.id } }); expect(stored).toMatchObject({ status: "COMPLETED", operationType: "catalog.validate" });
    const events = await prisma.outboxEvent.findMany({ where: { organizationId: value.organizationId, aggregateId: first.id } }); const serialized = JSON.stringify(events.map(({ payload }) => payload)); expect(serialized).not.toContain("syntheticId"); expect(serialized).not.toContain("permitted"); expect(events.every(({ payload }) => Object.keys(payload as object).sort().join(",") === "aggregateVersion,id,status")).toBe(true);
    await expect(prisma.commerceAdapterRequest.update({ where: { id: first.id }, data: { requestSchema: { forged: true }, rowVersion: 6 } })).rejects.toThrow(/CW004EE_ADAPTER_CONTENT_IMMUTABLE/u);
    await expect(prisma.commerceAdapterRequest.delete({ where: { id: first.id } })).rejects.toThrow(/CW004EE_ADAPTER_DELETE_FORBIDDEN/u);
  });

  it("rejects Adapter creation before Intent approval and supports governed rejection", async () => {
    const value = await fixture(); const intent = await createCommerceIntent(prisma, value.context, randomUUID(), intentInput(value));
    await expect(createCommerceAdapterRequest(prisma, value.context, randomUUID(), { commerceIntentId: intent.id, expectedVersion: 1, adapterType: "CRM", operationType: "customer.preview", requestSchema: {} })).rejects.toMatchObject({ code: "COMMERCE_INTENT_NOT_APPROVED" });
    await submitCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 1 }); await approveCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 2, reason: "Approved." });
    const adapter = await createCommerceAdapterRequest(prisma, value.context, randomUUID(), { commerceIntentId: intent.id, expectedVersion: 3, adapterType: "CRM", operationType: "customer.preview", requestSchema: {} }); await markCommerceAdapterRequestReady(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 1 }); await submitCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 2 }); await rejectCommerceAdapterRequest(prisma, value.context, randomUUID(), { id: adapter.id, expectedVersion: 3, reason: "Not authorized for future integration." }); expect((await prisma.commerceAdapterRequest.findUniqueOrThrow({ where: { id: adapter.id } })).status).toBe("REJECTED");
  });

  it("rolls back Kernel side effects and blocks cross-tenant reads and writes", async () => {
    const a = await fixture(); const b = await fixture(); const intent = await createCommerceIntent(prisma, a.context, randomUUID(), intentInput(a)); const before = await kernelCounts(b.organizationId);
    await expect(approveCommerceIntent(prisma, b.context, randomUUID(), { id: intent.id, expectedVersion: 1, reason: "Forged cross-tenant approval." })).rejects.toBeInstanceOf(CommerceNotFoundError);
    expect(await kernelCounts(b.organizationId)).toEqual(before);
    await withTenantTransaction(prisma, b.context, async (tx) => { expect(await tx.commerceIntent.findMany({ where: { id: intent.id } })).toHaveLength(0); await expect(tx.commerceAdapterRequest.create({ data: { organizationId: b.organizationId, commerceIntentId: intent.id, adapterType: "OTHER", operationType: "synthetic.preview", requestSchema: {}, requestedByMemberId: b.memberId } })).rejects.toThrow(); });
    await expect(withTenantTransaction(prisma, { ...a.context, organizationId: "" }, async (tx) => tx.commerceIntent.findMany())).rejects.toThrow();
  });

  it("maps stale versions to optimistic concurrency and never creates external execution objects", async () => {
    const value = await fixture(); const intent = await createCommerceIntent(prisma, value.context, randomUUID(), intentInput(value)); await submitCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 1 });
    await expect(submitCommerceIntent(prisma, value.context, randomUUID(), { id: intent.id, expectedVersion: 1 })).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    const models = Object.keys(prisma).join(" ").toLowerCase(); for (const forbidden of ["channellisting", "offerpriceversion", "inventoryitem", "commerceorder", "payment", "shipment"]) expect(models).not.toContain(forbidden);
    expect(canonicalJsonHash({ a: 1, b: 2 })).toBe(canonicalJsonHash({ b: 2, a: 1 }));
  });
});
