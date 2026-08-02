import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  acceptExperimentLearning,
  acceptOpportunityCandidate,
  activateMarket,
  activateOpportunityHypothesis,
  cancelExperiment,
  cancelExperimentRun,
  canonicalJsonHash,
  completeExperiment,
  createExperiment,
  createExperimentRun,
  createHumanOpportunityCandidate,
  createMarket,
  createMarketObservation,
  createOpportunityAssessment,
  ExperimentInvalidReferenceError,
  failExperimentRun,
  IdempotencyConflictError,
  markExperimentReady,
  markOpportunityHypothesisReady,
  OptimisticConcurrencyError,
  PrismaClient,
  proposeExperimentLearning,
  publishMarketObservation,
  recordExperimentMeasurement,
  rejectExperimentLearning,
  startExperiment,
  startExperimentRun,
  submitExperimentLearning,
  submitOpportunityCandidate,
  succeedExperimentRun,
  updateExperiment,
  withTenantTransaction
} from "@omnicommerce/database";
import type { CreateExperimentInput, ExperimentCommandResult } from "@omnicommerce/database";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
let database: TemporaryPostgresDatabase;
let prisma: PrismaClient;
let countryId: string;

interface Fixture { organizationId: string; userId: string; memberId: string; context: TenantContext; marketId: string; observationId: string; hypothesisId: string }

async function createFixture(): Promise<Fixture> {
  const organizationId = randomUUID(); const userId = randomUUID();
  await prisma.userAccount.create({ data: { id: userId, emailNormalized: `cw004ed-${userId}@example.invalid`, displayName: "CW-004E-D actor" } });
  await prisma.organization.create({ data: { id: organizationId, name: `CW-004E-D ${organizationId}` } });
  const member = await prisma.organizationMember.create({ data: { organizationId, userId } });
  const context = { organizationId, actorId: userId, correlationId: randomUUID() };
  const market = await createMarket(prisma, context, randomUUID(), { key: `experiment.${randomUUID().replaceAll("-", "")}`, name: "Synthetic experiment market", countryId, currencyCode: "USD", locale: "en-US", timezone: "UTC" });
  await activateMarket(prisma, context, randomUUID(), { id: market.id, expectedVersion: 1 });
  const observation = await createMarketObservation(prisma, context, randomUUID(), { marketId: market.id, observationKey: `experiment.${randomUUID().replaceAll("-", "")}`, sourceType: "SYNTHETIC_DATASET", sourceReference: `synthetic://cw004ed/${randomUUID()}`, sourceSnapshotHash: "d".repeat(64), metricKey: "market.synthetic.signal", metricValue: "42", unitCode: "INDEX", geographyScope: "COUNTRY", geographyCode: "ZZ", method: "Deterministic synthetic experiment fixture.", licenseType: "SYNTHETIC_TEST_ONLY", allowedUsage: { analysis: true }, observedAt: "2026-08-02T00:00:00.000Z", collectedAt: "2026-08-02T01:00:00.000Z" });
  await publishMarketObservation(prisma, context, randomUUID(), { id: observation.id, expectedVersion: 1 });
  const candidate = await createHumanOpportunityCandidate(prisma, context, randomUUID(), { marketId: market.id, proposedOwnerMemberId: member.id, title: "Synthetic experiment opportunity", hypothesisStatement: "Synthetic customers will exhibit a measurable and reproducible response.", falsificationCriteria: "The hypothesis is refuted when the controlled metric remains below threshold.", proposedSupportLinks: [{ sourceType: "MARKET_OBSERVATION", sourceId: observation.id, sourceVersion: 1, relation: "SUPPORTS" }] });
  await submitOpportunityCandidate(prisma, context, randomUUID(), { id: candidate.id, expectedVersion: 1 });
  const accepted = await acceptOpportunityCandidate(prisma, context, randomUUID(), { id: candidate.id, expectedVersion: 2, reason: "Synthetic acceptance." });
  const hypothesisId = accepted.hypothesisId!;
  await markOpportunityHypothesisReady(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 1 });
  const assessment = await createOpportunityAssessment(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 2, potentialScore: 70, evidenceConfidenceScore: 70, executionRiskScore: 20, complianceBlocked: false, commercialThresholdMet: true, summary: "Synthetic assessment." });
  await activateOpportunityHypothesis(prisma, context, randomUUID(), { id: hypothesisId, expectedVersion: 2, assessmentId: assessment.id, reason: "Synthetic activation." });
  return { organizationId, userId, memberId: member.id, context, marketId: market.id, observationId: observation.id, hypothesisId };
}

const experimentInput = (fixture: Fixture): CreateExperimentInput => ({ hypothesisId: fixture.hypothesisId, expectedVersion: 3, ownerMemberId: fixture.memberId, title: "Synthetic governed experiment", objective: "Measure a deterministic synthetic opportunity response.", method: "Execute a controlled synthetic procedure without external network access.", successCriteria: "The canonical synthetic metric reaches the declared threshold.", failureCriteria: "The canonical synthetic metric remains below the declared threshold.", measurementPlan: { metric: "conversion.rate", threshold: 0.2 } });
async function draft(fixture: Fixture): Promise<ExperimentCommandResult> { return createExperiment(prisma, fixture.context, randomUUID(), experimentInput(fixture)); }
async function active(fixture: Fixture): Promise<string> { const value = await draft(fixture); await markExperimentReady(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 1 }); await startExperiment(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 2 }); return value.id; }
async function completed(fixture: Fixture): Promise<{ experimentId: string; runId: string }> {
  const experimentId = await active(fixture);
  const run = await createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: { mode: "synthetic" } });
  await startExperimentRun(prisma, fixture.context, randomUUID(), { id: run.id, expectedVersion: 1 });
  await recordExperimentMeasurement(prisma, fixture.context, randomUUID(), { runId: run.id, expectedVersion: 2, metricKey: "conversion.rate", metricLabel: "Conversion rate", value: { decimal: "0.25" }, unit: "ratio", observedAt: "2026-08-02T02:00:00.000Z" });
  await succeedExperimentRun(prisma, fixture.context, randomUUID(), { id: run.id, expectedVersion: 2 });
  await completeExperiment(prisma, fixture.context, randomUUID(), { id: experimentId, expectedVersion: 3 });
  return { experimentId, runId: run.id };
}
async function counts(organizationId: string): Promise<number[]> { return Promise.all([prisma.auditEvent.count({ where: { organizationId } }), prisma.entityRevision.count({ where: { organizationId } }), prisma.outboxEvent.count({ where: { organizationId } }), prisma.idempotencyRecord.count({ where: { organizationId } })]); }

function gate(): { wait: Promise<void>; open: () => void } {
  let open = (): void => undefined;
  const wait = new Promise<void>((resolve) => { open = resolve; });
  return { wait, open };
}

async function expectBlocked<T>(operation: Promise<T>): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const outcome = await Promise.race([
    operation.then(() => "settled", () => "settled"),
    new Promise<"blocked">((resolve) => { timer = setTimeout(() => resolve("blocked"), 100); })
  ]);
  if (timer !== undefined) clearTimeout(timer);
  expect(outcome).toBe("blocked");
}

async function createActiveHypothesisWithoutSupport(fixture: Fixture): Promise<string> {
  const candidate = await prisma.opportunityCandidate.create({ data: {
    organizationId: fixture.organizationId,
    marketId: fixture.marketId,
    sourceType: "HUMAN_PROPOSED",
    proposedOwnerMemberId: fixture.memberId,
    title: "Synthetic unsupported opportunity",
    hypothesisStatement: "This directly created synthetic hypothesis intentionally has no supporting source.",
    falsificationCriteria: "The unsupported synthetic hypothesis is invalid when no governed support exists.",
    proposedSupportLinks: [{ sourceType: "MARKET_OBSERVATION", sourceId: fixture.observationId, sourceVersion: 1, relation: "SUPPORTS" }],
    status: "ACCEPTED",
    reviewReason: "Direct database invariant fixture.",
    reviewedByMemberId: fixture.memberId,
    reviewedAt: new Date()
  } });
  return (await prisma.opportunityHypothesis.create({ data: {
    organizationId: fixture.organizationId,
    candidateId: candidate.id,
    marketId: fixture.marketId,
    ownerMemberId: fixture.memberId,
    title: candidate.title,
    hypothesisStatement: candidate.hypothesisStatement,
    falsificationCriteria: candidate.falsificationCriteria,
    status: "ACTIVE",
    activatedAt: new Date(),
    activationReason: "Direct database invariant fixture."
  } })).id;
}

beforeAll(async () => {
  database = await createTemporaryPostgresDatabase({ prefix: "cw004ed_db", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
  prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect();
  countryId = (await prisma.country.create({ data: { alpha2: "XD", alpha3: "XXD", numericCode: "997", name: "Synthetic Experiment Country" } })).id;
}, 120_000);
afterAll(async () => { try { await prisma?.$disconnect(); } finally { await database?.drop(); } }, 120_000);

describe("CW-004E-D Experiment and Learning Foundation", () => {
  it("registers four permissions, four forced-RLS tables and one migration", async () => {
    expect((await prisma.permission.findMany({ where: { key: { startsWith: "experiment:" } } }))).toHaveLength(4);
    const rls = await prisma.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`SELECT relrowsecurity enabled, relforcerowsecurity forced FROM pg_class WHERE relname = ANY(ARRAY['experiment_experiment','experiment_run','experiment_measurement','experiment_learning'])`;
    expect(rls).toHaveLength(4); expect(rls.every(({ enabled, forced }) => enabled && forced)).toBe(true);
    const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260802000200_cw004e_experiment_learning_foundation/migration.sql", import.meta.url)), "utf8");
    expect(sql).toContain("'governance:manage'"); expect(sql).toContain("'opportunity:manage'"); expect(sql).toContain("'review:decide'"); expect(sql).not.toContain("permission_sync");
  });

  it("creates atomically, normalizes and replays without side effects", async () => {
    const fixture = await createFixture(); const key = randomUUID(); const input = { ...experimentInput(fixture), title: "  Synthetic governed experiment  " };
    const before = await counts(fixture.organizationId); const first = await createExperiment(prisma, fixture.context, key, input); const replay = await createExperiment(prisma, fixture.context, key, input);
    expect(replay).toEqual(first); expect((await prisma.experiment.findUniqueOrThrow({ where: { id: first.id } })).title).toBe("Synthetic governed experiment");
    expect((await counts(fixture.organizationId)).map((value, index) => value - before[index]!)).toEqual([1, 1, 1, 1]);
    await expect(createExperiment(prisma, fixture.context, key, { ...input, title: "Different experiment" })).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it("updates only DRAFT content atomically with normalized replay and a full revision hash", async () => {
    const fixture = await createFixture(); const created = await draft(fixture); const key = randomUUID(); const before = await counts(fixture.organizationId);
    const first = await updateExperiment(prisma, fixture.context, key, { id: created.id, expectedVersion: 1, title: "  Updated governed experiment  ", objective: "  Measure an updated deterministic synthetic opportunity response.  ", measurementPlan: { threshold: 0.3, metric: "conversion.rate" } });
    const replay = await updateExperiment(prisma, fixture.context, key, { id: created.id, expectedVersion: 1, title: "Updated governed experiment", objective: "Measure an updated deterministic synthetic opportunity response.", measurementPlan: { metric: "conversion.rate", threshold: 0.3 } });
    expect(replay).toEqual(first); expect(first.aggregateVersion).toBe(2);
    expect((await counts(fixture.organizationId)).map((value, index) => value - before[index]!)).toEqual([1, 1, 1, 1]);
    const stored = await prisma.experiment.findUniqueOrThrow({ where: { id: created.id } });
    expect(stored).toMatchObject({ title: "Updated governed experiment", objective: "Measure an updated deterministic synthetic opportunity response.", rowVersion: 2, status: "DRAFT" });
    const revision = await prisma.entityRevision.findFirstOrThrow({ where: { organizationId: fixture.organizationId, entityType: "EXPERIMENT", entityId: created.id, entityVersion: 2 } });
    expect(revision.payloadHash).toBe(canonicalJsonHash({ id: stored.id, hypothesisId: stored.hypothesisId, ownerMemberId: stored.ownerMemberId, title: stored.title, objective: stored.objective, method: stored.method, successCriteria: stored.successCriteria, failureCriteria: stored.failureCriteria, measurementPlan: stored.measurementPlan, status: "DRAFT", aggregateVersion: 2 }));
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { organizationId: fixture.organizationId, resourceId: created.id, action: "EXPERIMENT_UPDATED" } });
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: fixture.organizationId, aggregateId: created.id, eventType: "experiment.updated.v1" } });
    for (const redacted of [stored.objective, stored.method, stored.successCriteria, stored.failureCriteria, "conversion.rate"]) { expect(JSON.stringify(audit.summary)).not.toContain(redacted); expect(JSON.stringify(revision.changeSummary)).not.toContain(redacted); expect(JSON.stringify(event.payload)).not.toContain(redacted); }
    await expect(updateExperiment(prisma, fixture.context, key, { id: created.id, expectedVersion: 1, title: "Actually different" })).rejects.toBeInstanceOf(IdempotencyConflictError);
    await markExperimentReady(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 2 }); const rejectedBefore = await counts(fixture.organizationId);
    await expect(updateExperiment(prisma, fixture.context, randomUUID(), { id: created.id, expectedVersion: 3, title: "Forbidden outside DRAFT" })).rejects.toMatchObject({ code: "EXPERIMENT_NOT_DRAFT" });
    expect(await counts(fixture.organizationId)).toEqual(rejectedBefore);
  });

  it("freezes deterministic Hypothesis and SUPPORTS snapshots only from ACTIVE hypotheses", async () => {
    const fixture = await createFixture(); const first = await draft(fixture); const second = await draft(fixture);
    await markExperimentReady(prisma, fixture.context, randomUUID(), { id: first.id, expectedVersion: 1 }); await markExperimentReady(prisma, fixture.context, randomUUID(), { id: second.id, expectedVersion: 1 });
    const [a, b] = await Promise.all([prisma.experiment.findUniqueOrThrow({ where: { id: first.id } }), prisma.experiment.findUniqueOrThrow({ where: { id: second.id } })]);
    expect(a.hypothesisSnapshotHash).toBe(b.hypothesisSnapshotHash); expect(canonicalJsonHash(a.hypothesisSnapshot)).toBe(a.hypothesisSnapshotHash);
    const inactive = await prisma.opportunityHypothesis.updateMany({ where: { id: fixture.hypothesisId, rowVersion: 3 }, data: { status: "SUPPORTED", rowVersion: 4, concludedAt: new Date(), conclusionReason: "Synthetic conclusion." } }); expect(inactive.count).toBe(1);
    const pending = await createExperiment(prisma, fixture.context, randomUUID(), { ...experimentInput(fixture), expectedVersion: 4 });
    await expect(markExperimentReady(prisma, fixture.context, randomUUID(), { id: pending.id, expectedVersion: 1 })).rejects.toMatchObject({ code: "EXPERIMENT_HYPOTHESIS_NOT_ACTIVE" });
  });

  it("rejects direct database writes that violate cross-table state and parent invariants", async () => {
    const unsupported = await createFixture(); const unsupportedHypothesisId = await createActiveHypothesisWithoutSupport(unsupported);
    const unsupportedExperiment = await createExperiment(prisma, unsupported.context, randomUUID(), { ...experimentInput(unsupported), hypothesisId: unsupportedHypothesisId, expectedVersion: 1 });
    await expect(prisma.experiment.update({ where: { id: unsupportedExperiment.id }, data: { status: "READY", rowVersion: 2, hypothesisVersion: 1, hypothesisSnapshot: { synthetic: true }, hypothesisSnapshotHash: "a".repeat(64) } })).rejects.toThrow(/CW004ED_READY_SUPPORT_REQUIRED/);

    const inactive = await createFixture(); const inactiveExperiment = await draft(inactive);
    await prisma.opportunityHypothesis.update({ where: { id: inactive.hypothesisId }, data: { status: "SUPPORTED", rowVersion: 4, concludedAt: new Date(), conclusionReason: "Direct invariant conclusion." } });
    await expect(prisma.experiment.update({ where: { id: inactiveExperiment.id }, data: { status: "READY", rowVersion: 2, hypothesisVersion: 4, hypothesisSnapshot: { synthetic: true }, hypothesisSnapshotHash: "b".repeat(64) } })).rejects.toThrow(/CW004ED_READY_HYPOTHESIS_NOT_ACTIVE/);

    const fixture = await createFixture(); const activeExperimentId = await active(fixture);
    await expect(prisma.experiment.update({ where: { id: activeExperimentId }, data: { status: "COMPLETED", rowVersion: 4, completedAt: new Date() } })).rejects.toThrow(/CW004ED_COMPLETE_RESULTS_REQUIRED/);

    const draftExperiment = await draft(fixture);
    await expect(prisma.experimentRun.create({ data: { organizationId: fixture.organizationId, experimentId: draftExperiment.id, runNo: 1, operatorMemberId: fixture.memberId, executionContext: {} } })).rejects.toThrow(/CW004ED_RUN_PARENT_NOT_ACTIVE/);

    const plannedRun = await createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId: activeExperimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: {} });
    await expect(prisma.experimentMeasurement.create({ data: { organizationId: fixture.organizationId, experimentId: activeExperimentId, runId: plannedRun.id, measurementNo: 1, metricKey: "synthetic.metric", metricLabel: "Synthetic metric", value: { value: 1 }, observedAt: new Date(), recordedByMemberId: fixture.memberId, payloadHash: "c".repeat(64) } })).rejects.toThrow(/CW004ED_MEASUREMENT_RUN_NOT_MEASURABLE/);
    await expect(prisma.experimentLearning.create({ data: { organizationId: fixture.organizationId, experimentId: activeExperimentId, hypothesisId: fixture.hypothesisId, learningNo: 1, proposedByMemberId: fixture.memberId, outcome: "INCONCLUSIVE", statement: "This direct learning must be rejected before experiment completion.", implication: "No governed implication may exist before the parent experiment completes.", experimentSnapshot: { synthetic: true }, experimentSnapshotHash: "d".repeat(64) } })).rejects.toThrow(/CW004ED_LEARNING_PARENT_NOT_COMPLETED/);

    const otherExperimentId = await active(fixture);
    await expect(prisma.experimentMeasurement.create({ data: { organizationId: fixture.organizationId, experimentId: otherExperimentId, runId: plannedRun.id, measurementNo: 1, metricKey: "synthetic.metric", metricLabel: "Synthetic metric", value: { value: 1 }, observedAt: new Date(), recordedByMemberId: fixture.memberId, payloadHash: "e".repeat(64) } })).rejects.toThrow(/CW004ED_PARENT_REFERENCE_MISMATCH/);
  });

  it("serializes Ready behind a concurrent Support append and freezes one complete Hypothesis version", async () => {
    const fixture = await createFixture(); const experiment = await draft(fixture);
    const observation = await createMarketObservation(prisma, fixture.context, randomUUID(), { marketId: fixture.marketId, observationKey: `experiment.concurrent.${randomUUID().replaceAll("-", "")}`, sourceType: "SYNTHETIC_DATASET", sourceReference: `synthetic://cw004ed/concurrent/${randomUUID()}`, sourceSnapshotHash: "f".repeat(64), metricKey: "market.synthetic.concurrent", metricValue: "84", unitCode: "INDEX", geographyScope: "COUNTRY", geographyCode: "ZZ", method: "Deterministic concurrent support fixture.", licenseType: "SYNTHETIC_TEST_ONLY", allowedUsage: { analysis: true }, observedAt: "2026-08-02T03:00:00.000Z", collectedAt: "2026-08-02T04:00:00.000Z" });
    await publishMarketObservation(prisma, fixture.context, randomUUID(), { id: observation.id, expectedVersion: 1 });
    const locked = gate(); const release = gate();
    const append = prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM opportunity_hypothesis WHERE organization_id = ${fixture.organizationId}::uuid AND id = ${fixture.hypothesisId}::uuid FOR UPDATE`;
      await transaction.opportunitySupportLink.create({ data: { id: randomUUID(), organizationId: fixture.organizationId, hypothesisId: fixture.hypothesisId, sourceType: "MARKET_OBSERVATION", marketObservationId: observation.id, sourceVersion: 1, relation: "SUPPORTS", createdByMemberId: fixture.memberId } });
      await transaction.opportunityHypothesis.update({ where: { id: fixture.hypothesisId }, data: { rowVersion: 4 } });
      locked.open(); await release.wait;
    });
    await locked.wait;
    const ready = markExperimentReady(prisma, fixture.context, randomUUID(), { id: experiment.id, expectedVersion: 1 });
    try { await expectBlocked(ready); } finally { release.open(); }
    await append; await ready;
    const stored = await prisma.experiment.findUniqueOrThrow({ where: { id: experiment.id } });
    const snapshot = stored.hypothesisSnapshot as { hypothesisVersion: number; supportSnapshot: unknown[]; supportSnapshotHash: string };
    expect(snapshot.hypothesisVersion).toBe(4); expect(snapshot.supportSnapshot).toHaveLength(2);
    expect(canonicalJsonHash(snapshot.supportSnapshot)).toBe(snapshot.supportSnapshotHash);
    expect(canonicalJsonHash(snapshot)).toBe(stored.hypothesisSnapshotHash);
  });

  it("enforces Experiment state, lifecycle, immutable content and no-delete", async () => {
    const fixture = await createFixture(); const value = await draft(fixture);
    await expect(startExperiment(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 1 })).rejects.toMatchObject({ code: "EXPERIMENT_NOT_READY" });
    await markExperimentReady(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 1 }); await startExperiment(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 2 });
    await expect(prisma.experiment.update({ where: { id: value.id }, data: { title: "Forbidden", rowVersion: 4 } })).rejects.toThrow(/CW004ED_EXPERIMENT_CONTENT_IMMUTABLE/);
    await expect(prisma.experiment.delete({ where: { id: value.id } })).rejects.toThrow(/CW004ED_EXPERIMENT_DELETE_FORBIDDEN/);
    await expect(startExperiment(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 3 })).rejects.toMatchObject({ code: "EXPERIMENT_NOT_READY" });
  });

  it("normalizes cancellation reason, replays it and keeps it out of summaries/events", async () => {
    const fixture = await createFixture(); const value = await draft(fixture); const key = randomUUID();
    const first = await cancelExperiment(prisma, fixture.context, key, { id: value.id, expectedVersion: 1, reason: "  synthetic cancellation  " }); const replay = await cancelExperiment(prisma, fixture.context, key, { id: value.id, expectedVersion: 1, reason: "synthetic cancellation" }); expect(replay).toEqual(first);
    const stored = await prisma.experiment.findUniqueOrThrow({ where: { id: value.id } }); expect(stored.cancellationReason).toBe("synthetic cancellation");
    const audit = await prisma.auditEvent.findFirstOrThrow({ where: { organizationId: fixture.organizationId, resourceId: value.id, action: "EXPERIMENT_STATUS_CHANGED" } }); const event = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: fixture.organizationId, aggregateId: value.id, eventType: "experiment.status.changed.v1" } });
    expect(JSON.stringify(audit.summary)).not.toContain("synthetic cancellation"); expect(JSON.stringify(event.payload)).not.toContain("synthetic cancellation");
  });

  it("allows only one concurrent Experiment start", async () => {
    const fixture = await createFixture(); const value = await draft(fixture); await markExperimentReady(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 1 });
    const results = await Promise.allSettled([startExperiment(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 2 }), startExperiment(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 2 })]);
    expect(results.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect(results.filter(({ status }) => status === "rejected")).toHaveLength(1);
  });

  it("allocates concurrent Run numbers strictly and blocks invalid states", async () => {
    const fixture = await createFixture(); const experimentId = await active(fixture);
    const values = await Promise.all([1, 2, 3].map(() => createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: { synthetic: true } })));
    expect(values.map(({ runNo }) => runNo).sort()).toEqual([1, 2, 3]);
    await expect(succeedExperimentRun(prisma, fixture.context, randomUUID(), { id: values[0]!.id, expectedVersion: 1 })).rejects.toMatchObject({ code: "EXPERIMENT_RUN_NOT_RUNNING" });
  });

  it("enforces Run lifecycle, reasons, immutable context and no-delete", async () => {
    const fixture = await createFixture(); const experimentId = await active(fixture); const run = await createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: { mode: "synthetic" } });
    await startExperimentRun(prisma, fixture.context, randomUUID(), { id: run.id, expectedVersion: 1 }); await failExperimentRun(prisma, fixture.context, randomUUID(), { id: run.id, expectedVersion: 2, reason: "  synthetic failure  " });
    expect((await prisma.experimentRun.findUniqueOrThrow({ where: { id: run.id } })).failureReason).toBe("synthetic failure");
    await expect(prisma.experimentRun.update({ where: { id: run.id }, data: { executionContext: { changed: true }, rowVersion: 4 } })).rejects.toThrow(/CW004ED_RUN_CONTENT_IMMUTABLE/);
    await expect(prisma.experimentRun.delete({ where: { id: run.id } })).rejects.toThrow(/CW004ED_RUN_DELETE_FORBIDDEN/);
  });

  it("allows PLANNED cancellation and binds reason only to revision hash", async () => {
    const fixture = await createFixture(); const experimentId = await active(fixture); const run = await createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: {} });
    await cancelExperimentRun(prisma, fixture.context, randomUUID(), { id: run.id, expectedVersion: 1, reason: "Synthetic operator cancellation." });
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { organizationId: fixture.organizationId, aggregateId: run.id, eventType: "experiment.run.status.changed.v1" } }); expect(JSON.stringify(event.payload)).not.toContain("Synthetic operator cancellation");
  });

  it("allocates Measurement numbers, hashes canonical payload and makes rows append-only", async () => {
    const fixture = await createFixture(); const experimentId = await active(fixture); const run = await createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: {} }); await startExperimentRun(prisma, fixture.context, randomUUID(), { id: run.id, expectedVersion: 1 });
    const input = { runId: run.id, expectedVersion: 2, metricKey: " conversion.rate ", metricLabel: " Conversion rate ", value: { b: 2, a: 1 }, observedAt: "2026-08-02T02:00:00.000Z" };
    const results = await Promise.all([recordExperimentMeasurement(prisma, fixture.context, randomUUID(), input), recordExperimentMeasurement(prisma, fixture.context, randomUUID(), { ...input, metricKey: "conversion.secondary" })]);
    expect(results.map(({ measurementNo }) => measurementNo).sort()).toEqual([1, 2]); expect(results[0].payloadHash).toMatch(/^[0-9a-f]{64}$/u);
    await expect(prisma.experimentMeasurement.update({ where: { id: results[0].id }, data: { metricLabel: "Changed" } })).rejects.toThrow(/CW004ED_MEASUREMENT_UPDATE_FORBIDDEN/);
    await expect(prisma.experimentMeasurement.delete({ where: { id: results[0].id } })).rejects.toThrow(/CW004ED_MEASUREMENT_DELETE_FORBIDDEN/);
  });

  it("requires a terminal Run and Measurement before completion", async () => {
    const fixture = await createFixture(); const experimentId = await active(fixture);
    const before = await counts(fixture.organizationId); await expect(completeExperiment(prisma, fixture.context, randomUUID(), { id: experimentId, expectedVersion: 3 })).rejects.toMatchObject({ code: "EXPERIMENT_RESULTS_REQUIRED" }); expect(await counts(fixture.organizationId)).toEqual(before);
  });

  it("serializes Complete behind concurrent Run creation and leaves no failed Kernel residue", async () => {
    const fixture = await createFixture(); const experimentId = await active(fixture);
    const terminal = await createExperimentRun(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 3, operatorMemberId: fixture.memberId, executionContext: { sequence: 1 } });
    await startExperimentRun(prisma, fixture.context, randomUUID(), { id: terminal.id, expectedVersion: 1 });
    await recordExperimentMeasurement(prisma, fixture.context, randomUUID(), { runId: terminal.id, expectedVersion: 2, metricKey: "completion.metric", metricLabel: "Completion metric", value: { value: 1 }, observedAt: "2026-08-02T05:00:00.000Z" });
    await succeedExperimentRun(prisma, fixture.context, randomUUID(), { id: terminal.id, expectedVersion: 2 });
    const before = await counts(fixture.organizationId); const runId = randomUUID(); const locked = gate(); const release = gate();
    const createRun = prisma.$transaction(async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM experiment_experiment WHERE organization_id = ${fixture.organizationId}::uuid AND id = ${experimentId}::uuid FOR UPDATE`;
      await transaction.experimentRun.create({ data: { id: runId, organizationId: fixture.organizationId, experimentId, runNo: 2, operatorMemberId: fixture.memberId, executionContext: { sequence: 2 } } });
      locked.open(); await release.wait;
    });
    await locked.wait;
    const complete = completeExperiment(prisma, fixture.context, randomUUID(), { id: experimentId, expectedVersion: 3 });
    try { await expectBlocked(complete); } finally { release.open(); }
    await createRun;
    await expect(complete).rejects.toMatchObject({ code: "EXPERIMENT_NONTERMINAL_RUNS" });
    expect(await counts(fixture.organizationId)).toEqual(before);
    expect(await prisma.experiment.findUniqueOrThrow({ where: { id: experimentId } })).toMatchObject({ status: "ACTIVE", rowVersion: 3 });
    expect(await prisma.experimentRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ status: "PLANNED", runNo: 2 });
  });

  it("creates Learning only from COMPLETED experiments with deterministic sequence and snapshot", async () => {
    const fixture = await createFixture(); const activeId = await active(fixture); await expect(proposeExperimentLearning(prisma, fixture.context, randomUUID(), { experimentId: activeId, expectedVersion: 3, outcome: "INCONCLUSIVE", statement: "This statement is long enough for validation.", implication: "This implication is also long enough for validation." })).rejects.toMatchObject({ code: "EXPERIMENT_NOT_COMPLETED" });
    const { experimentId } = await completed(fixture); const input = { experimentId, expectedVersion: 4, outcome: "SUPPORTS_HYPOTHESIS" as const, statement: "The synthetic result supports the bounded opportunity hypothesis.", implication: "Proceed only to human-governed follow-up analysis and no automatic execution." };
    const values = await Promise.all([proposeExperimentLearning(prisma, fixture.context, randomUUID(), input), proposeExperimentLearning(prisma, fixture.context, randomUUID(), { ...input, outcome: "INCONCLUSIVE" })]); expect(values.map(({ learningNo }) => learningNo).sort()).toEqual([1, 2]);
    const rows = await prisma.experimentLearning.findMany({ where: { experimentId }, orderBy: { learningNo: "asc" } }); expect(rows[0]!.experimentSnapshotHash).toBe(rows[1]!.experimentSnapshotHash); expect(canonicalJsonHash(rows[0]!.experimentSnapshot)).toBe(rows[0]!.experimentSnapshotHash);
  });

  it("governs Learning review reasons without leaking or mutating upstream domains", async () => {
    const fixture = await createFixture(); const { experimentId } = await completed(fixture); const before = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: fixture.hypothesisId } });
    const learning = await proposeExperimentLearning(prisma, fixture.context, randomUUID(), { experimentId, expectedVersion: 4, outcome: "WEAKENS_HYPOTHESIS", statement: "The synthetic outcome weakens the current opportunity hypothesis.", implication: "A human should reconsider the next bounded experiment before any decision." });
    await submitExperimentLearning(prisma, fixture.context, randomUUID(), { id: learning.id, expectedVersion: 1 }); const key = randomUUID(); const accepted = await acceptExperimentLearning(prisma, fixture.context, key, { id: learning.id, expectedVersion: 2, reason: "  Accepted as governed learning.  " }); expect(await acceptExperimentLearning(prisma, fixture.context, key, { id: learning.id, expectedVersion: 2, reason: "Accepted as governed learning." })).toEqual(accepted);
    const after = await prisma.opportunityHypothesis.findUniqueOrThrow({ where: { id: fixture.hypothesisId } }); expect(after).toEqual(before);
    const event = await prisma.outboxEvent.findFirstOrThrow({ where: { aggregateId: learning.id, eventType: "experiment.learning.status.changed.v1", aggregateVersion: 3 } }); expect(JSON.stringify(event.payload)).not.toContain("Accepted as governed learning"); expect(JSON.stringify(event.payload)).not.toContain("weakens");
    await expect(rejectExperimentLearning(prisma, fixture.context, randomUUID(), { id: learning.id, expectedVersion: 3, reason: "No." })).rejects.toMatchObject({ code: "EXPERIMENT_LEARNING_NOT_PENDING_REVIEW" });
  });

  it("isolates tenants, rejects cross-tenant references and leaves failed commands atomic", async () => {
    const owner = await createFixture(); const other = await createFixture(); const value = await draft(owner); const before = await counts(other.organizationId);
    await withTenantTransaction(prisma, other.context, async (transaction) => { expect(await transaction.experiment.findUnique({ where: { id: value.id } })).toBeNull(); await expect(transaction.experiment.updateMany({ where: { id: value.id }, data: { title: "forged", rowVersion: 2 } })).resolves.toMatchObject({ count: 0 }); });
    await expect(createExperiment(prisma, other.context, randomUUID(), { ...experimentInput(other), hypothesisId: owner.hypothesisId })).rejects.toBeInstanceOf(ExperimentInvalidReferenceError); expect(await counts(other.organizationId)).toEqual(before);
  });

  it("rejects stale expectedVersion and preserves Kernel atomicity", async () => {
    const fixture = await createFixture(); const value = await draft(fixture); const before = await counts(fixture.organizationId);
    await expect(markExperimentReady(prisma, fixture.context, randomUUID(), { id: value.id, expectedVersion: 99 })).rejects.toBeInstanceOf(OptimisticConcurrencyError); expect(await counts(fixture.organizationId)).toEqual(before);
  });
});
