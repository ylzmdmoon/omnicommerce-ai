import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type Experiment,
  type ExperimentLearning,
  type ExperimentMeasurement,
  type ExperimentRun,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const METRIC_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;
const DOMAIN = "EXPERIMENT_AND_LEARNING";
const EVENT_SOURCE = "/omnicommerce/experiment-learning";

export type ExperimentStatus = "DRAFT" | "READY" | "ACTIVE" | "COMPLETED" | "CANCELLED";
export type ExperimentRunStatus = "PLANNED" | "RUNNING" | "SUCCEEDED" | "FAILED" | "CANCELLED";
export type ExperimentLearningStatus = "PROPOSED" | "PENDING_REVIEW" | "ACCEPTED" | "REJECTED";
export type ExperimentLearningOutcome = "SUPPORTS_HYPOTHESIS" | "WEAKENS_HYPOTHESIS" | "INCONCLUSIVE" | "OPERATIONAL_ONLY";

export interface CreateExperimentInput {
  hypothesisId: string;
  expectedVersion: number;
  ownerMemberId: string;
  title: string;
  objective: string;
  method: string;
  successCriteria: string;
  failureCriteria: string;
  measurementPlan: unknown;
}
export interface VersionedExperimentInput { id: string; expectedVersion: number }
export interface UpdateExperimentInput extends VersionedExperimentInput {
  ownerMemberId?: string;
  title?: string;
  objective?: string;
  method?: string;
  successCriteria?: string;
  failureCriteria?: string;
  measurementPlan?: unknown;
}
export interface ReasonedExperimentInput extends VersionedExperimentInput { reason: string }
export interface CreateExperimentRunInput {
  experimentId: string;
  expectedVersion: number;
  operatorMemberId: string;
  executionContext: unknown;
}
export interface RecordExperimentMeasurementInput {
  runId: string;
  expectedVersion: number;
  metricKey: string;
  metricLabel: string;
  value: unknown;
  unit?: string | null;
  observedAt: string | Date;
}
export interface CreateExperimentLearningInput {
  experimentId: string;
  expectedVersion: number;
  outcome: ExperimentLearningOutcome;
  statement: string;
  implication: string;
}
export interface ExperimentCommandOptions { causationId?: string | null }
export type ExperimentCommandResult = {
  id: string;
  resourceType: "EXPERIMENT" | "EXPERIMENT_RUN" | "EXPERIMENT_MEASUREMENT" | "EXPERIMENT_LEARNING";
  status: string;
  aggregateVersion: number;
  correlationId: string;
  experimentId?: string;
  runId?: string;
  runNo?: number;
  measurementNo?: number;
  learningNo?: number;
  payloadHash?: string;
}
export interface ExperimentCursorPageInput { limit?: number; cursor?: string }
export interface ExperimentCursorPage<T> { items: T[]; nextCursor: string | null }

export class ExperimentValidationError extends Error {
  constructor(message: string, readonly code = "VALIDATION_FAILED") { super(message); this.name = "ExperimentValidationError"; }
}
export class ExperimentInvalidReferenceError extends Error {
  constructor(message: string) { super(message); this.name = "ExperimentInvalidReferenceError"; }
}
export class ExperimentNotFoundError extends Error {
  constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "ExperimentNotFoundError"; }
}
export class ExperimentStateConflictError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "ExperimentStateConflictError"; }
}
export class ExperimentConflictError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "ExperimentConflictError"; }
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) throw new ExperimentValidationError(`${field} must be a UUID.`);
}
function assertVersion(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new ExperimentValidationError("expectedVersion must be a positive safe integer.");
}
function assertIdempotencyKey(value: string): void {
  if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new ExperimentValidationError("Idempotency-Key must contain 1-128 safe characters.");
}
function text(value: string, field: string, min: number, max: number): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length < min || normalized.length > max) throw new ExperimentValidationError(`${field} must contain ${min}-${max} characters.`);
  return normalized;
}
function json(value: unknown, field: string): Prisma.InputJsonValue {
  function walk(item: unknown, depth: number): unknown {
    if (depth > 20) throw new ExperimentValidationError(`${field} exceeds the maximum nesting depth.`);
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, depth + 1));
    if (typeof item === "object") {
      const result: Record<string, unknown> = {};
      for (const [key, entry] of Object.entries(item as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right))) {
        if (entry === undefined) throw new ExperimentValidationError(`${field} cannot contain undefined.`);
        result[key] = walk(entry, depth + 1);
      }
      return result;
    }
    throw new ExperimentValidationError(`${field} must be valid JSON.`);
  }
  const normalized = walk(value, 0);
  return normalized === null
    ? Prisma.JsonNull as unknown as Prisma.InputJsonValue
    : normalized as Prisma.InputJsonValue;
}
function objectJson(value: unknown, field: string): Prisma.InputJsonObject {
  const normalized = json(value, field);
  if (normalized === null || Array.isArray(normalized) || typeof normalized !== "object") throw new ExperimentValidationError(`${field} must be a JSON object.`);
  return normalized as Prisma.InputJsonObject;
}
function date(value: string | Date, field: string): Date {
  const parsed = value instanceof Date ? new Date(value) : new Date(value);
  if (Number.isNaN(parsed.getTime())) throw new ExperimentValidationError(`${field} must be an ISO-8601 timestamp.`);
  return parsed;
}

async function activeMember(transaction: Prisma.TransactionClient, organizationId: string, memberId: string): Promise<void> {
  const member = await transaction.organizationMember.findFirst({ where: { id: memberId, organizationId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new ExperimentInvalidReferenceError("An ACTIVE Organization Member was not found.");
}
async function actorMember(transaction: Prisma.TransactionClient, tenant: TenantContext): Promise<string> {
  if (tenant.actorId === null) throw new ExperimentValidationError("A human organization member is required for this command.");
  const member = await transaction.organizationMember.findFirst({ where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new ExperimentInvalidReferenceError("The actor is not an ACTIVE member of the organization.");
  return member.id;
}
async function lockExperiment(transaction: Prisma.TransactionClient, organizationId: string, experimentId: string): Promise<Experiment | null> {
  const locked = await transaction.$queryRaw<Array<{ id: string }>>`
    SELECT id
    FROM experiment_experiment
    WHERE organization_id = ${organizationId}::uuid
      AND id = ${experimentId}::uuid
    FOR UPDATE
  `;
  if (locked.length !== 1) return null;
  return transaction.experiment.findFirst({ where: { id: experimentId, organizationId } });
}
function options(value: ExperimentCommandOptions): { causationId?: string | null } {
  return value.causationId === undefined ? {} : { causationId: value.causationId };
}
function isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"; }

type SupportSnapshot = {
  supportLinkId: string;
  sourceType: string;
  sourceId: string;
  sourceVersion: number;
  sourceStatus: string;
  relation: string;
};

async function hypothesisSnapshot(transaction: Prisma.TransactionClient, organizationId: string, hypothesisId: string, requireReady = true): Promise<{ snapshot: Prisma.InputJsonObject; hash: string }> {
  await transaction.$queryRaw`SELECT id FROM opportunity_hypothesis WHERE organization_id = ${organizationId}::uuid AND id = ${hypothesisId}::uuid FOR UPDATE`;
  const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: hypothesisId, organizationId } });
  if (hypothesis === null) throw new ExperimentInvalidReferenceError("Opportunity Hypothesis was not found.");
  if (requireReady && hypothesis.status !== "ACTIVE") throw new ExperimentStateConflictError("EXPERIMENT_HYPOTHESIS_NOT_ACTIVE", "Opportunity Hypothesis must be ACTIVE.");
  const links = await transaction.opportunitySupportLink.findMany({
    where: { organizationId, hypothesisId },
    include: { factRevision: { select: { status: true } }, evidenceRevision: { select: { status: true } }, marketObservation: { select: { status: true } } },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });
  const supports: SupportSnapshot[] = links.map((link) => ({
    supportLinkId: link.id,
    sourceType: link.sourceType,
    sourceId: link.factRevisionId ?? link.evidenceRevisionId ?? link.marketObservationId ?? "",
    sourceVersion: link.sourceVersion,
    sourceStatus: link.factRevision?.status ?? link.evidenceRevision?.status ?? link.marketObservation?.status ?? "UNKNOWN",
    relation: link.relation
  })).filter((link) => link.relation === "SUPPORTS" && ["VERIFIED", "PUBLISHED"].includes(link.sourceStatus))
    .sort((left, right) => `${left.sourceType}:${left.sourceId}:${left.sourceVersion}`.localeCompare(`${right.sourceType}:${right.sourceId}:${right.sourceVersion}`));
  if (requireReady && supports.length < 1) throw new ExperimentValidationError("At least one valid SUPPORTS link is required.", "EXPERIMENT_SUPPORT_REQUIRED");
  const supportSnapshotHash = canonicalJsonHash(supports);
  const snapshot: Prisma.InputJsonObject = {
    hypothesisId: hypothesis.id,
    hypothesisVersion: hypothesis.rowVersion,
    status: hypothesis.status,
    title: hypothesis.title,
    hypothesisStatement: hypothesis.hypothesisStatement,
    falsificationCriteria: hypothesis.falsificationCriteria,
    marketId: hypothesis.marketId,
    segmentId: hypothesis.segmentId,
    ownerMemberId: hypothesis.ownerMemberId,
    supportSnapshot: supports,
    supportSnapshotHash
  };
  return { snapshot, hash: canonicalJsonHash(snapshot) };
}

function experimentHash(value: Experiment, status = value.status, reason = value.cancellationReason, snapshot: Prisma.JsonValue | Prisma.InputJsonValue | null = value.hypothesisSnapshot, snapshotHash = value.hypothesisSnapshotHash, hypothesisVersion = value.hypothesisVersion): string {
  return canonicalJsonHash({ id: value.id, hypothesisId: value.hypothesisId, ownerMemberId: value.ownerMemberId, title: value.title, objective: value.objective, method: value.method, successCriteria: value.successCriteria, failureCriteria: value.failureCriteria, measurementPlan: value.measurementPlan, status, aggregateVersion: status === value.status ? value.rowVersion : value.rowVersion + 1, hypothesisVersion, hypothesisSnapshot: snapshot, hypothesisSnapshotHash: snapshotHash, cancellationReason: reason });
}

export async function createExperiment(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateExperimentInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.hypothesisId, "hypothesisId"); assertUuid(input.ownerMemberId, "ownerMemberId"); assertVersion(input.expectedVersion);
  const request = { hypothesisId: input.hypothesisId, expectedVersion: input.expectedVersion, ownerMemberId: input.ownerMemberId, title: text(input.title, "title", 1, 200), objective: text(input.objective, "objective", 20, 4000), method: text(input.method, "method", 20, 8000), successCriteria: text(input.successCriteria, "successCriteria", 20, 4000), failureCriteria: text(input.failureCriteria, "failureCriteria", 20, 4000), measurementPlan: objectJson(input.measurementPlan, "measurementPlan") };
  const id = randomUUID();
  const response: ExperimentCommandResult = { id, resourceType: "EXPERIMENT", status: "DRAFT", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "experiment.create", idempotencyKey, request, responseStatus: 201, ...options(commandOptions),
    audit: { action: "EXPERIMENT_CREATED", resourceType: "EXPERIMENT", resourceId: id, summary: { status: "DRAFT", aggregateVersion: 1 } },
    revision: { entityType: "EXPERIMENT", entityId: id, entityVersion: 1, payloadHash: canonicalJsonHash({ id, ...request, status: "DRAFT", aggregateVersion: 1 }), changeSummary: { operation: "CREATE", status: "DRAFT" } },
    event: { source: EVENT_SOURCE, type: "experiment.created.v1", subject: `experiment/${id}`, aggregateType: "EXPERIMENT", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, hypothesisId: request.hypothesisId, status: "DRAFT", aggregateVersion: 1, domain: DOMAIN } },
    execute: async (transaction) => {
      const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: request.hypothesisId, organizationId: tenant.organizationId }, select: { rowVersion: true } });
      if (hypothesis === null) throw new ExperimentInvalidReferenceError("Opportunity Hypothesis was not found.");
      if (hypothesis.rowVersion !== request.expectedVersion) throw new OptimisticConcurrencyError();
      await activeMember(transaction, tenant.organizationId, request.ownerMemberId);
      await transaction.experiment.create({ data: {
        id,
        organizationId: tenant.organizationId,
        hypothesisId: request.hypothesisId,
        ownerMemberId: request.ownerMemberId,
        title: request.title,
        objective: request.objective,
        method: request.method,
        successCriteria: request.successCriteria,
        failureCriteria: request.failureCriteria,
        measurementPlan: request.measurementPlan
      } });
      return response;
    }
  });
}

export async function updateExperiment(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: UpdateExperimentInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "experimentId"); assertVersion(input.expectedVersion);
  if (input.ownerMemberId !== undefined) assertUuid(input.ownerMemberId, "ownerMemberId");
  const request = {
    id: input.id,
    expectedVersion: input.expectedVersion,
    ...(input.ownerMemberId === undefined ? {} : { ownerMemberId: input.ownerMemberId }),
    ...(input.title === undefined ? {} : { title: text(input.title, "title", 1, 200) }),
    ...(input.objective === undefined ? {} : { objective: text(input.objective, "objective", 20, 4000) }),
    ...(input.method === undefined ? {} : { method: text(input.method, "method", 20, 8000) }),
    ...(input.successCriteria === undefined ? {} : { successCriteria: text(input.successCriteria, "successCriteria", 20, 4000) }),
    ...(input.failureCriteria === undefined ? {} : { failureCriteria: text(input.failureCriteria, "failureCriteria", 20, 4000) }),
    ...(input.measurementPlan === undefined ? {} : { measurementPlan: objectJson(input.measurementPlan, "measurementPlan") })
  };
  if (Object.keys(request).length === 2) throw new ExperimentValidationError("At least one mutable Experiment field is required.");
  let hypothesisId = ""; let revisionHash = "";
  const response: ExperimentCommandResult = { id: input.id, resourceType: "EXPERIMENT", status: "DRAFT", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "experiment.update", idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_UPDATED", resourceType: "EXPERIMENT", resourceId: input.id, summary: { status: "DRAFT", aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "EXPERIMENT", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { operation: "UPDATE", status: "DRAFT" } }),
    event: () => ({ source: EVENT_SOURCE, type: "experiment.updated.v1", subject: `experiment/${input.id}`, aggregateType: "EXPERIMENT", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, hypothesisId, status: "DRAFT", aggregateVersion: response.aggregateVersion, domain: DOMAIN } }),
    execute: async (transaction) => {
      const experiment = await lockExperiment(transaction, tenant.organizationId, input.id);
      if (experiment === null) throw new ExperimentNotFoundError("Experiment");
      if (experiment.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (experiment.status !== "DRAFT") throw new ExperimentStateConflictError("EXPERIMENT_NOT_DRAFT", "Only a DRAFT Experiment can be updated.");
      if (request.ownerMemberId !== undefined) await activeMember(transaction, tenant.organizationId, request.ownerMemberId);
      hypothesisId = experiment.hypothesisId;
      const next = {
        ownerMemberId: request.ownerMemberId ?? experiment.ownerMemberId,
        title: request.title ?? experiment.title,
        objective: request.objective ?? experiment.objective,
        method: request.method ?? experiment.method,
        successCriteria: request.successCriteria ?? experiment.successCriteria,
        failureCriteria: request.failureCriteria ?? experiment.failureCriteria,
        measurementPlan: (request.measurementPlan ?? experiment.measurementPlan) as Prisma.InputJsonObject
      };
      const updated = await transaction.experiment.updateMany({
        where: { id: input.id, organizationId: tenant.organizationId, status: "DRAFT", rowVersion: input.expectedVersion },
        data: { ...next, rowVersion: { increment: 1 } }
      });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = canonicalJsonHash({ id: experiment.id, hypothesisId: experiment.hypothesisId, ...next, status: "DRAFT", aggregateVersion: response.aggregateVersion });
      return response;
    }
  });
}

type ExperimentTransitionKind = "READY" | "START" | "COMPLETE" | "CANCEL";
async function transitionExperiment(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: ExperimentTransitionKind, input: VersionedExperimentInput | ReasonedExperimentInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "experimentId"); assertVersion(input.expectedVersion);
  const reason = kind === "CANCEL" ? text((input as ReasonedExperimentInput).reason, "reason", 1, 2000) : null;
  const target: ExperimentStatus = kind === "READY" ? "READY" : kind === "START" ? "ACTIVE" : kind === "COMPLETE" ? "COMPLETED" : "CANCELLED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let revisionHash = ""; let hypothesisId = ""; let snapshotHash: string | null = null;
  const response: ExperimentCommandResult = { id: input.id, resourceType: "EXPERIMENT", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `experiment.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_STATUS_CHANGED", resourceType: "EXPERIMENT", resourceId: input.id, summary: { previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "EXPERIMENT", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "experiment.status.changed.v1", subject: `experiment/${input.id}`, aggregateType: "EXPERIMENT", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, hypothesisId, previousStatus, status: target, aggregateVersion: response.aggregateVersion, ...(snapshotHash === null ? {} : { hypothesisSnapshotHash: snapshotHash }), domain: DOMAIN } }),
    execute: async (transaction) => {
      const experiment = await lockExperiment(transaction, tenant.organizationId, input.id);
      if (experiment === null) throw new ExperimentNotFoundError("Experiment");
      if (experiment.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      previousStatus = experiment.status; hypothesisId = experiment.hypothesisId;
      let data: Prisma.ExperimentUncheckedUpdateManyInput;
      let snapshot: Prisma.InputJsonObject | null = null;
      if (kind === "READY") {
        if (experiment.status !== "DRAFT") throw new ExperimentStateConflictError("EXPERIMENT_NOT_DRAFT", "Experiment must be DRAFT.");
        const frozen = await hypothesisSnapshot(transaction, tenant.organizationId, experiment.hypothesisId);
        snapshot = frozen.snapshot; snapshotHash = frozen.hash;
        data = { status: "READY", hypothesisVersion: Number(frozen.snapshot.hypothesisVersion), hypothesisSnapshot: frozen.snapshot, hypothesisSnapshotHash: frozen.hash, rowVersion: { increment: 1 } };
      } else if (kind === "START") {
        if (experiment.status !== "READY") throw new ExperimentStateConflictError("EXPERIMENT_NOT_READY", "Experiment must be READY.");
        data = { status: "ACTIVE", startedAt: new Date(), rowVersion: { increment: 1 } };
      } else if (kind === "COMPLETE") {
        if (experiment.status !== "ACTIVE") throw new ExperimentStateConflictError("EXPERIMENT_NOT_ACTIVE", "Experiment must be ACTIVE.");
        const [terminalRuns, nonterminalRuns, measurements] = await Promise.all([
          transaction.experimentRun.count({ where: { organizationId: tenant.organizationId, experimentId: input.id, status: { in: ["SUCCEEDED", "FAILED", "CANCELLED"] } } }),
          transaction.experimentRun.count({ where: { organizationId: tenant.organizationId, experimentId: input.id, status: { in: ["PLANNED", "RUNNING"] } } }),
          transaction.experimentMeasurement.count({ where: { organizationId: tenant.organizationId, experimentId: input.id } })
        ]);
        if (terminalRuns < 1 || measurements < 1) throw new ExperimentStateConflictError("EXPERIMENT_RESULTS_REQUIRED", "A terminal Run and a Measurement are required.");
        if (nonterminalRuns > 0) throw new ExperimentStateConflictError("EXPERIMENT_NONTERMINAL_RUNS", "Every Experiment Run must be terminal before completion.");
        data = { status: "COMPLETED", completedAt: new Date(), rowVersion: { increment: 1 } };
      } else {
        if (!["DRAFT", "READY", "ACTIVE"].includes(experiment.status)) throw new ExperimentStateConflictError("EXPERIMENT_NOT_CANCELLABLE", "Experiment cannot be cancelled from its current state.");
        if (experiment.status === "DRAFT") {
          const frozen = await hypothesisSnapshot(transaction, tenant.organizationId, experiment.hypothesisId, false);
          snapshot = frozen.snapshot; snapshotHash = frozen.hash;
          data = { status: "CANCELLED", hypothesisVersion: Number(frozen.snapshot.hypothesisVersion), hypothesisSnapshot: frozen.snapshot, hypothesisSnapshotHash: frozen.hash, cancelledAt: new Date(), cancellationReason: reason, rowVersion: { increment: 1 } };
        } else {
          data = { status: "CANCELLED", cancelledAt: new Date(), cancellationReason: reason, rowVersion: { increment: 1 } };
        }
      }
      const updated = await transaction.experiment.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: experiment.status, rowVersion: input.expectedVersion }, data });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = experimentHash(experiment, target, reason ?? experiment.cancellationReason, snapshot ?? experiment.hypothesisSnapshot, snapshotHash ?? experiment.hypothesisSnapshotHash, snapshot === null ? experiment.hypothesisVersion : Number(snapshot.hypothesisVersion));
      return response;
    }
  });
}
export const markExperimentReady = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionExperiment(p, t, k, "READY", i, o);
export const startExperiment = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionExperiment(p, t, k, "START", i, o);
export const completeExperiment = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionExperiment(p, t, k, "COMPLETE", i, o);
export const cancelExperiment = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionExperiment(p, t, k, "CANCEL", i, o);

export async function createExperimentRun(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateExperimentRunInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.experimentId, "experimentId"); assertUuid(input.operatorMemberId, "operatorMemberId"); assertVersion(input.expectedVersion);
  const request = { experimentId: input.experimentId, expectedVersion: input.expectedVersion, operatorMemberId: input.operatorMemberId, executionContext: objectJson(input.executionContext, "executionContext") };
  const id = randomUUID(); let runNo = 0; let revisionHash = "";
  const response: ExperimentCommandResult = { id, experimentId: input.experimentId, resourceType: "EXPERIMENT_RUN", status: "PLANNED", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "experiment.run.create", idempotencyKey, request, responseStatus: 201, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_RUN_CREATED", resourceType: "EXPERIMENT_RUN", resourceId: id, summary: { experimentId: input.experimentId, runNo, status: "PLANNED", aggregateVersion: 1 } }),
    revision: () => ({ entityType: "EXPERIMENT_RUN", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", status: "PLANNED", runNo } }),
    event: () => ({ source: EVENT_SOURCE, type: "experiment.run.created.v1", subject: `experiment-run/${id}`, aggregateType: "EXPERIMENT_RUN", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, experimentId: input.experimentId, runNo, status: "PLANNED", aggregateVersion: 1, domain: DOMAIN } }),
    execute: async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM experiment_experiment WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${input.experimentId}::uuid FOR UPDATE`;
      const experiment = await transaction.experiment.findFirst({ where: { id: input.experimentId, organizationId: tenant.organizationId } });
      if (experiment === null) throw new ExperimentNotFoundError("Experiment");
      if (experiment.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (experiment.status !== "ACTIVE") throw new ExperimentStateConflictError("EXPERIMENT_NOT_ACTIVE", "Experiment must be ACTIVE.");
      await activeMember(transaction, tenant.organizationId, input.operatorMemberId);
      const max = await transaction.experimentRun.aggregate({ where: { organizationId: tenant.organizationId, experimentId: input.experimentId }, _max: { runNo: true } });
      runNo = (max._max.runNo ?? 0) + 1; response.runNo = runNo;
      await transaction.experimentRun.create({ data: { id, organizationId: tenant.organizationId, experimentId: input.experimentId, runNo, operatorMemberId: input.operatorMemberId, executionContext: request.executionContext } });
      revisionHash = canonicalJsonHash({ id, ...request, runNo, status: "PLANNED", aggregateVersion: 1 });
      return response;
    }
  });
}

type RunTransitionKind = "START" | "SUCCEED" | "FAIL" | "CANCEL";
async function transitionRun(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: RunTransitionKind, input: VersionedExperimentInput | ReasonedExperimentInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "runId"); assertVersion(input.expectedVersion);
  const reason = ["FAIL", "CANCEL"].includes(kind) ? text((input as ReasonedExperimentInput).reason, "reason", 1, 2000) : null;
  const target: ExperimentRunStatus = kind === "START" ? "RUNNING" : kind === "SUCCEED" ? "SUCCEEDED" : kind === "FAIL" ? "FAILED" : "CANCELLED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let experimentId = ""; let runNo = 0; let revisionHash = "";
  const response: ExperimentCommandResult = { id: input.id, resourceType: "EXPERIMENT_RUN", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `experiment.run.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_RUN_STATUS_CHANGED", resourceType: "EXPERIMENT_RUN", resourceId: input.id, summary: { experimentId, runNo, previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "EXPERIMENT_RUN", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "experiment.run.status.changed.v1", subject: `experiment-run/${input.id}`, aggregateType: "EXPERIMENT_RUN", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, experimentId, runNo, previousStatus, status: target, aggregateVersion: response.aggregateVersion, domain: DOMAIN } }),
    execute: async (transaction) => {
      const run = await transaction.experimentRun.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
      if (run === null) throw new ExperimentNotFoundError("Experiment Run");
      if (run.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      previousStatus = run.status; experimentId = run.experimentId; runNo = run.runNo; response.experimentId = experimentId; response.runNo = runNo;
      if (kind === "START") {
        const experiment = await lockExperiment(transaction, tenant.organizationId, run.experimentId);
        if (experiment?.status !== "ACTIVE") throw new ExperimentStateConflictError("EXPERIMENT_NOT_ACTIVE", "Experiment must be ACTIVE.");
        if (run.status !== "PLANNED") throw new ExperimentStateConflictError("EXPERIMENT_RUN_NOT_PLANNED", "Run must be PLANNED.");
      } else if (kind === "SUCCEED" || kind === "FAIL") {
        if (run.status !== "RUNNING") throw new ExperimentStateConflictError("EXPERIMENT_RUN_NOT_RUNNING", "Run must be RUNNING.");
      } else if (!["PLANNED", "RUNNING"].includes(run.status)) throw new ExperimentStateConflictError("EXPERIMENT_RUN_NOT_CANCELLABLE", "Run cannot be cancelled from its current state.");
      const now = new Date();
      const data: Prisma.ExperimentRunUncheckedUpdateManyInput = { status: target, rowVersion: { increment: 1 }, ...(kind === "START" ? { startedAt: now } : {}), ...(kind === "SUCCEED" ? { finishedAt: now } : {}), ...(kind === "FAIL" ? { finishedAt: now, failureReason: reason } : {}), ...(kind === "CANCEL" ? { finishedAt: now, cancellationReason: reason } : {}) };
      const updated = await transaction.experimentRun.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: run.status, rowVersion: input.expectedVersion }, data });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = canonicalJsonHash({ id: run.id, experimentId: run.experimentId, runNo: run.runNo, operatorMemberId: run.operatorMemberId, executionContext: run.executionContext, previousStatus: run.status, status: target, aggregateVersion: response.aggregateVersion, reason });
      return response;
    }
  });
}
export const startExperimentRun = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionRun(p, t, k, "START", i, o);
export const succeedExperimentRun = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionRun(p, t, k, "SUCCEED", i, o);
export const failExperimentRun = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionRun(p, t, k, "FAIL", i, o);
export const cancelExperimentRun = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionRun(p, t, k, "CANCEL", i, o);

export async function recordExperimentMeasurement(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: RecordExperimentMeasurementInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.runId, "runId"); assertVersion(input.expectedVersion);
  const metricKey = input.metricKey.normalize("NFKC").trim().toLowerCase(); if (!METRIC_KEY_PATTERN.test(metricKey)) throw new ExperimentValidationError("metricKey is invalid.");
  const observedAt = date(input.observedAt, "observedAt");
  const request = { runId: input.runId, expectedVersion: input.expectedVersion, metricKey, metricLabel: text(input.metricLabel, "metricLabel", 1, 200), value: json(input.value, "value"), unit: input.unit === undefined || input.unit === null ? null : text(input.unit, "unit", 1, 100), observedAt: observedAt.toISOString() };
  const id = randomUUID(); let experimentId = ""; let measurementNo = 0;
  const payloadHash = canonicalJsonHash({ metricKey: request.metricKey, metricLabel: request.metricLabel, value: request.value, unit: request.unit, observedAt: request.observedAt });
  const response: ExperimentCommandResult = { id, runId: input.runId, resourceType: "EXPERIMENT_MEASUREMENT", status: "RECORDED", aggregateVersion: 1, correlationId: tenant.correlationId, payloadHash };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "experiment.measurement.record", idempotencyKey, request, responseStatus: 201, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_MEASUREMENT_RECORDED", resourceType: "EXPERIMENT_MEASUREMENT", resourceId: id, summary: { experimentId, runId: input.runId, measurementNo, metricKey, aggregateVersion: 1 } }),
    revision: { entityType: "EXPERIMENT_MEASUREMENT", entityId: id, entityVersion: 1, payloadHash, changeSummary: { operation: "RECORD", metricKey } },
    event: () => ({ source: EVENT_SOURCE, type: "experiment.measurement.recorded.v1", subject: `experiment-measurement/${id}`, aggregateType: "EXPERIMENT_MEASUREMENT", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, experimentId, runId: input.runId, measurementNo, metricKey, payloadHash, aggregateVersion: 1, domain: DOMAIN } }),
    execute: async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM experiment_run WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${input.runId}::uuid FOR UPDATE`;
      const run = await transaction.experimentRun.findFirst({ where: { id: input.runId, organizationId: tenant.organizationId } });
      if (run === null) throw new ExperimentNotFoundError("Experiment Run");
      if (run.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (!["RUNNING", "SUCCEEDED"].includes(run.status)) throw new ExperimentStateConflictError("EXPERIMENT_RUN_NOT_MEASURABLE", "Measurements require a RUNNING or SUCCEEDED Run.");
      const recordedByMemberId = await actorMember(transaction, tenant); experimentId = run.experimentId; response.experimentId = experimentId;
      const max = await transaction.experimentMeasurement.aggregate({ where: { organizationId: tenant.organizationId, runId: input.runId }, _max: { measurementNo: true } });
      measurementNo = (max._max.measurementNo ?? 0) + 1; response.measurementNo = measurementNo;
      await transaction.experimentMeasurement.create({ data: { id, organizationId: tenant.organizationId, experimentId, runId: input.runId, measurementNo, metricKey, metricLabel: request.metricLabel, value: request.value, unit: request.unit, observedAt, recordedByMemberId, payloadHash } });
      return response;
    }
  });
}

async function experimentSnapshot(transaction: Prisma.TransactionClient, organizationId: string, experiment: Experiment): Promise<{ snapshot: Prisma.InputJsonObject; hash: string }> {
  const runs = await transaction.experimentRun.findMany({ where: { organizationId, experimentId: experiment.id, status: { in: ["SUCCEEDED", "FAILED", "CANCELLED"] } }, orderBy: [{ runNo: "asc" }, { id: "asc" }] });
  const measurements = await transaction.experimentMeasurement.findMany({ where: { organizationId, experimentId: experiment.id }, orderBy: [{ runId: "asc" }, { measurementNo: "asc" }, { id: "asc" }] });
  const snapshot: Prisma.InputJsonObject = {
    experimentId: experiment.id,
    experimentVersion: experiment.rowVersion,
    experimentStatus: experiment.status,
    hypothesisId: experiment.hypothesisId,
    hypothesisVersion: experiment.hypothesisVersion,
    hypothesisSnapshotHash: experiment.hypothesisSnapshotHash,
    terminalRuns: runs.map((run) => ({ id: run.id, runNo: run.runNo, status: run.status, aggregateVersion: run.rowVersion, startedAt: run.startedAt?.toISOString() ?? null, finishedAt: run.finishedAt?.toISOString() ?? null })),
    measurements: measurements.map((measurement) => ({ id: measurement.id, runId: measurement.runId, measurementNo: measurement.measurementNo, metricKey: measurement.metricKey, observedAt: measurement.observedAt.toISOString(), payloadHash: measurement.payloadHash }))
  };
  return { snapshot, hash: canonicalJsonHash(snapshot) };
}

export async function proposeExperimentLearning(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateExperimentLearningInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.experimentId, "experimentId"); assertVersion(input.expectedVersion);
  const outcomes = new Set<ExperimentLearningOutcome>(["SUPPORTS_HYPOTHESIS", "WEAKENS_HYPOTHESIS", "INCONCLUSIVE", "OPERATIONAL_ONLY"]); if (!outcomes.has(input.outcome)) throw new ExperimentValidationError("outcome is invalid.");
  const request = { experimentId: input.experimentId, expectedVersion: input.expectedVersion, outcome: input.outcome, statement: text(input.statement, "statement", 20, 5000), implication: text(input.implication, "implication", 20, 5000) };
  const id = randomUUID(); let learningNo = 0; let snapshotHash = "";
  const response: ExperimentCommandResult = { id, experimentId: input.experimentId, resourceType: "EXPERIMENT_LEARNING", status: "PROPOSED", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "experiment.learning.propose", idempotencyKey, request, responseStatus: 201, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_LEARNING_PROPOSED", resourceType: "EXPERIMENT_LEARNING", resourceId: id, summary: { experimentId: input.experimentId, learningNo, outcome: input.outcome, status: "PROPOSED", aggregateVersion: 1 } }),
    revision: () => ({ entityType: "EXPERIMENT_LEARNING", entityId: id, entityVersion: 1, payloadHash: canonicalJsonHash({ id, ...request, learningNo, experimentSnapshotHash: snapshotHash, status: "PROPOSED", aggregateVersion: 1 }), changeSummary: { operation: "PROPOSE", outcome: input.outcome, status: "PROPOSED" } }),
    event: () => ({ source: EVENT_SOURCE, type: "experiment.learning.proposed.v1", subject: `experiment-learning/${id}`, aggregateType: "EXPERIMENT_LEARNING", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, experimentId: input.experimentId, learningNo, outcome: input.outcome, status: "PROPOSED", experimentSnapshotHash: snapshotHash, aggregateVersion: 1, domain: DOMAIN } }),
    execute: async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM experiment_experiment WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${input.experimentId}::uuid FOR UPDATE`;
      const experiment = await transaction.experiment.findFirst({ where: { id: input.experimentId, organizationId: tenant.organizationId } });
      if (experiment === null) throw new ExperimentNotFoundError("Experiment");
      if (experiment.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (experiment.status !== "COMPLETED") throw new ExperimentStateConflictError("EXPERIMENT_NOT_COMPLETED", "Experiment must be COMPLETED.");
      const proposedByMemberId = await actorMember(transaction, tenant);
      const max = await transaction.experimentLearning.aggregate({ where: { organizationId: tenant.organizationId, experimentId: input.experimentId }, _max: { learningNo: true } });
      learningNo = (max._max.learningNo ?? 0) + 1; response.learningNo = learningNo;
      const frozen = await experimentSnapshot(transaction, tenant.organizationId, experiment); snapshotHash = frozen.hash;
      await transaction.experimentLearning.create({ data: { id, organizationId: tenant.organizationId, experimentId: input.experimentId, hypothesisId: experiment.hypothesisId, learningNo, proposedByMemberId, outcome: input.outcome, statement: request.statement, implication: request.implication, experimentSnapshot: frozen.snapshot, experimentSnapshotHash: frozen.hash } });
      return response;
    }
  });
}

type LearningTransitionKind = "SUBMIT" | "ACCEPT" | "REJECT";
async function transitionLearning(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: LearningTransitionKind, input: VersionedExperimentInput | ReasonedExperimentInput, commandOptions: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "learningId"); assertVersion(input.expectedVersion);
  const reason = kind === "SUBMIT" ? null : text((input as ReasonedExperimentInput).reason, "reason", 1, 2000);
  const target: ExperimentLearningStatus = kind === "SUBMIT" ? "PENDING_REVIEW" : kind === "ACCEPT" ? "ACCEPTED" : "REJECTED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let experimentId = ""; let learningNo = 0; let snapshotHash = ""; let revisionHash = "";
  const response: ExperimentCommandResult = { id: input.id, resourceType: "EXPERIMENT_LEARNING", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `experiment.learning.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "EXPERIMENT_LEARNING_STATUS_CHANGED", resourceType: "EXPERIMENT_LEARNING", resourceId: input.id, summary: { experimentId, learningNo, previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "EXPERIMENT_LEARNING", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "experiment.learning.status.changed.v1", subject: `experiment-learning/${input.id}`, aggregateType: "EXPERIMENT_LEARNING", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, experimentId, learningNo, previousStatus, status: target, experimentSnapshotHash: snapshotHash, aggregateVersion: response.aggregateVersion, domain: DOMAIN } }),
    execute: async (transaction) => {
      const learning = await transaction.experimentLearning.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
      if (learning === null) throw new ExperimentNotFoundError("Experiment Learning");
      if (learning.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      previousStatus = learning.status; experimentId = learning.experimentId; learningNo = learning.learningNo; snapshotHash = learning.experimentSnapshotHash; response.experimentId = experimentId; response.learningNo = learningNo;
      if (kind === "SUBMIT" && learning.status !== "PROPOSED") throw new ExperimentStateConflictError("EXPERIMENT_LEARNING_NOT_PROPOSED", "Learning must be PROPOSED.");
      if (kind !== "SUBMIT" && learning.status !== "PENDING_REVIEW") throw new ExperimentStateConflictError("EXPERIMENT_LEARNING_NOT_PENDING_REVIEW", "Learning must be PENDING_REVIEW.");
      const now = new Date(); const reviewer = kind === "SUBMIT" ? null : await actorMember(transaction, tenant);
      const data: Prisma.ExperimentLearningUncheckedUpdateManyInput = { status: target, rowVersion: { increment: 1 }, ...(kind === "SUBMIT" ? { submittedAt: now } : { reviewedAt: now, reviewedByMemberId: reviewer, ...(kind === "ACCEPT" ? { acceptanceReason: reason } : { rejectionReason: reason }) }) };
      const updated = await transaction.experimentLearning.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: learning.status, rowVersion: input.expectedVersion }, data });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = canonicalJsonHash({ id: learning.id, experimentId: learning.experimentId, hypothesisId: learning.hypothesisId, learningNo: learning.learningNo, outcome: learning.outcome, statement: learning.statement, implication: learning.implication, experimentSnapshotHash: learning.experimentSnapshotHash, previousStatus: learning.status, status: target, aggregateVersion: response.aggregateVersion, reviewReason: reason });
      return response;
    }
  });
}
export const submitExperimentLearning = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionLearning(p, t, k, "SUBMIT", i, o);
export const acceptExperimentLearning = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionLearning(p, t, k, "ACCEPT", i, o);
export const rejectExperimentLearning = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedExperimentInput, o: ExperimentCommandOptions = {}): Promise<ExperimentCommandResult> => transitionLearning(p, t, k, "REJECT", i, o);

type Cursor = { createdAt: string; id: string };
function pageLimit(value?: number): number { const result = value ?? 50; if (!Number.isInteger(result) || result < 1 || result > 100) throw new ExperimentValidationError("limit must be an integer from 1 to 100."); return result; }
function encodeCursor(value: { createdAt: Date; id: string }): string { return Buffer.from(JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id }), "utf8").toString("base64url"); }
function decodeCursor(value?: string): Cursor | null { if (value === undefined) return null; try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor; if (!UUID_PATTERN.test(parsed.id) || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error(); return parsed; } catch { throw new ExperimentValidationError("cursor is invalid."); } }
function cursorWhere(cursor: Cursor | null): { OR?: Array<{ createdAt: { gt: Date } } | { createdAt: Date; id: { gt: string } }> } { return cursor === null ? {} : { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] }; }
function pageRows<T extends { createdAt: Date; id: string }>(rows: T[], limit: number): ExperimentCursorPage<T> { const hasNext = rows.length > limit; const items = hasNext ? rows.slice(0, limit) : rows; const last = items.at(-1); return { items, nextCursor: hasNext && last ? encodeCursor(last) : null }; }

export async function listExperiments(prisma: PrismaClient, tenant: TenantContext, page: ExperimentCursorPageInput = {}): Promise<ExperimentCursorPage<Experiment>> { const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => pageRows(await tx.experiment.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit)); }
export async function getExperiment(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<Experiment> { assertUuid(id, "experimentId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.experiment.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (!row) throw new ExperimentNotFoundError("Experiment"); return row; }); }
export async function listExperimentRuns(prisma: PrismaClient, tenant: TenantContext, experimentId: string, page: ExperimentCursorPageInput = {}): Promise<ExperimentCursorPage<ExperimentRun>> { assertUuid(experimentId, "experimentId"); const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => { if (!(await tx.experiment.findFirst({ where: { id: experimentId, organizationId: tenant.organizationId }, select: { id: true } }))) throw new ExperimentNotFoundError("Experiment"); return pageRows(await tx.experimentRun.findMany({ where: { organizationId: tenant.organizationId, experimentId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit); }); }
export async function getExperimentRun(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<ExperimentRun> { assertUuid(id, "runId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.experimentRun.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (!row) throw new ExperimentNotFoundError("Experiment Run"); return row; }); }
export async function listExperimentMeasurements(prisma: PrismaClient, tenant: TenantContext, runId: string, page: ExperimentCursorPageInput = {}): Promise<ExperimentCursorPage<ExperimentMeasurement>> { assertUuid(runId, "runId"); const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => { if (!(await tx.experimentRun.findFirst({ where: { id: runId, organizationId: tenant.organizationId }, select: { id: true } }))) throw new ExperimentNotFoundError("Experiment Run"); return pageRows(await tx.experimentMeasurement.findMany({ where: { organizationId: tenant.organizationId, runId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit); }); }
export async function listExperimentLearnings(prisma: PrismaClient, tenant: TenantContext, experimentId: string, page: ExperimentCursorPageInput = {}): Promise<ExperimentCursorPage<ExperimentLearning>> { assertUuid(experimentId, "experimentId"); const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => { if (!(await tx.experiment.findFirst({ where: { id: experimentId, organizationId: tenant.organizationId }, select: { id: true } }))) throw new ExperimentNotFoundError("Experiment"); return pageRows(await tx.experimentLearning.findMany({ where: { organizationId: tenant.organizationId, experimentId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit); }); }
export async function getExperimentLearning(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<ExperimentLearning> { assertUuid(id, "learningId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.experimentLearning.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (!row) throw new ExperimentNotFoundError("Experiment Learning"); return row; }); }

export function mapExperimentDatabaseError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError();
  if (message.includes("CW004ED_PARENT_REFERENCE_MISMATCH")) return new ExperimentInvalidReferenceError("An Experiment parent reference is invalid for the active organization.");
  if (message.includes("CW004ED_READY_HYPOTHESIS_NOT_ACTIVE")) return new ExperimentStateConflictError("EXPERIMENT_HYPOTHESIS_NOT_ACTIVE", "Opportunity Hypothesis must be ACTIVE.");
  if (message.includes("CW004ED_READY_SUPPORT_REQUIRED")) return new ExperimentStateConflictError("EXPERIMENT_SUPPORT_REQUIRED", "At least one valid SUPPORTS link is required.");
  if (message.includes("CW004ED_COMPLETE_RESULTS_REQUIRED")) return new ExperimentStateConflictError("EXPERIMENT_RESULTS_REQUIRED", "A terminal Run and a Measurement are required.");
  if (message.includes("CW004ED_COMPLETE_NONTERMINAL_RUN")) return new ExperimentStateConflictError("EXPERIMENT_NONTERMINAL_RUNS", "Every Experiment Run must be terminal before completion.");
  if (message.includes("CW004ED_RUN_PARENT_NOT_ACTIVE")) return new ExperimentStateConflictError("EXPERIMENT_NOT_ACTIVE", "Experiment must be ACTIVE.");
  if (message.includes("CW004ED_MEASUREMENT_RUN_NOT_MEASURABLE")) return new ExperimentStateConflictError("EXPERIMENT_RUN_NOT_MEASURABLE", "Measurements require a RUNNING or SUCCEEDED Run.");
  if (message.includes("CW004ED_LEARNING_PARENT_NOT_COMPLETED")) return new ExperimentStateConflictError("EXPERIMENT_NOT_COMPLETED", "Experiment must be COMPLETED.");
  if (message.includes("STATE_CONFLICT") || message.includes("CONTENT_IMMUTABLE") || message.includes("DELETE_FORBIDDEN")) return new ExperimentStateConflictError("EXPERIMENT_RESOURCE_STATE_CONFLICT", "The governed Experiment resource cannot be changed in its current state.");
  if (isUnique(error)) return new ExperimentConflictError("EXPERIMENT_NUMBER_CONFLICT", "A concurrent sequence allocation conflicted.");
  return error;
}
