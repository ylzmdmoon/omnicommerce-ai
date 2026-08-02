import { Inject, Injectable } from "@nestjs/common";
import type {
  CreateExperimentLearningRequest,
  CreateExperimentRequest,
  CreateExperimentRunRequest,
  ExperimentCommandResponse,
  ExperimentDetailResource,
  ExperimentLearningDetailResource,
  ExperimentLearningListResponse,
  ExperimentLearningResource,
  ExperimentLearningResponse,
  ExperimentListResponse,
  ExperimentMeasurementListResponse,
  ExperimentMeasurementResource,
  ExperimentReasonRequest,
  ExperimentResource,
  ExperimentResponse,
  ExperimentRunDetailResource,
  ExperimentRunListResponse,
  ExperimentRunResource,
  ExperimentRunResponse,
  RecordExperimentMeasurementRequest,
  TenantContext,
  UpdateExperimentRequest
} from "@omnicommerce/contracts";
import {
  acceptExperimentLearning,
  cancelExperiment,
  cancelExperimentRun,
  completeExperiment,
  createExperiment,
  createExperimentRun,
  ExperimentConflictError,
  ExperimentInvalidReferenceError,
  ExperimentNotFoundError,
  ExperimentStateConflictError,
  ExperimentValidationError,
  failExperimentRun,
  getExperiment,
  getExperimentLearning,
  getExperimentRun,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listExperimentLearnings,
  listExperimentMeasurements,
  listExperimentRuns,
  listExperiments,
  mapExperimentDatabaseError,
  markExperimentReady,
  OptimisticConcurrencyError,
  proposeExperimentLearning,
  recordExperimentMeasurement,
  rejectExperimentLearning,
  startExperiment,
  startExperimentRun,
  submitExperimentLearning,
  succeedExperimentRun,
  type ExperimentCommandResult,
  updateExperiment
} from "@omnicommerce/database";
import type { Experiment, ExperimentLearning, ExperimentMeasurement, ExperimentRun } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import {
  codedConflict,
  codedUnprocessable,
  concurrencyConflict,
  idempotencyConflict,
  idempotencyInProgress,
  invalidReference,
  resourceNotFound,
  validationFailed
} from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }

@Injectable()
export class ExperimentLearningService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async create(tenant: TenantContext, key: string, expectedVersion: number, input: CreateExperimentRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => createExperiment(this.prisma, tenant, key, { ...input, expectedVersion }))); }
  async update(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: UpdateExperimentRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => updateExperiment(this.prisma, tenant, key, { id, expectedVersion, ...input }))); }
  async ready(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<ExperimentCommandResponse> { return response(await this.run(() => markExperimentReady(this.prisma, tenant, key, { id, expectedVersion }))); }
  async start(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<ExperimentCommandResponse> { return response(await this.run(() => startExperiment(this.prisma, tenant, key, { id, expectedVersion }))); }
  async complete(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<ExperimentCommandResponse> { return response(await this.run(() => completeExperiment(this.prisma, tenant, key, { id, expectedVersion }))); }
  async cancel(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ExperimentReasonRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => cancelExperiment(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async experiments(tenant: TenantContext, page: PageQuery): Promise<ExperimentListResponse> { const result = await this.run(() => listExperiments(this.prisma, tenant, page)); return { data: result.items.map(experimentResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async experiment(tenant: TenantContext, id: string): Promise<ExperimentResponse> { return { data: experimentDetail(await this.run(() => getExperiment(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  async createRun(tenant: TenantContext, key: string, experimentId: string, expectedVersion: number, input: CreateExperimentRunRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => createExperimentRun(this.prisma, tenant, key, { experimentId, expectedVersion, ...input }))); }
  async startRun(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<ExperimentCommandResponse> { return response(await this.run(() => startExperimentRun(this.prisma, tenant, key, { id, expectedVersion }))); }
  async succeedRun(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<ExperimentCommandResponse> { return response(await this.run(() => succeedExperimentRun(this.prisma, tenant, key, { id, expectedVersion }))); }
  async failRun(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ExperimentReasonRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => failExperimentRun(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async cancelRun(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ExperimentReasonRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => cancelExperimentRun(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async runs(tenant: TenantContext, experimentId: string, page: PageQuery): Promise<ExperimentRunListResponse> { const result = await this.run(() => listExperimentRuns(this.prisma, tenant, experimentId, page)); return { data: result.items.map(runResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async runDetail(tenant: TenantContext, id: string): Promise<ExperimentRunResponse> { return { data: runDetail(await this.run(() => getExperimentRun(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  async recordMeasurement(tenant: TenantContext, key: string, runId: string, expectedVersion: number, input: RecordExperimentMeasurementRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => recordExperimentMeasurement(this.prisma, tenant, key, { runId, expectedVersion, ...input }))); }
  async measurements(tenant: TenantContext, runId: string, page: PageQuery): Promise<ExperimentMeasurementListResponse> { const result = await this.run(() => listExperimentMeasurements(this.prisma, tenant, runId, page)); return { data: result.items.map(measurementResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }

  async proposeLearning(tenant: TenantContext, key: string, experimentId: string, expectedVersion: number, input: CreateExperimentLearningRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => proposeExperimentLearning(this.prisma, tenant, key, { experimentId, expectedVersion, ...input }))); }
  async submitLearning(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<ExperimentCommandResponse> { return response(await this.run(() => submitExperimentLearning(this.prisma, tenant, key, { id, expectedVersion }))); }
  async acceptLearning(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ExperimentReasonRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => acceptExperimentLearning(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async rejectLearning(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: ExperimentReasonRequest): Promise<ExperimentCommandResponse> { return response(await this.run(() => rejectExperimentLearning(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async learnings(tenant: TenantContext, experimentId: string, page: PageQuery): Promise<ExperimentLearningListResponse> { const result = await this.run(() => listExperimentLearnings(this.prisma, tenant, experimentId, page)); return { data: result.items.map(learningResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async learning(tenant: TenantContext, id: string): Promise<ExperimentLearningResponse> { return { data: learningDetail(await this.run(() => getExperimentLearning(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (raw) {
      const error = mapExperimentDatabaseError(raw);
      if (error instanceof ExperimentValidationError) { if (error.code === "VALIDATION_FAILED") throw validationFailed(error.message); throw codedUnprocessable(error.code, "Experiment validation failed", error.message); }
      if (error instanceof ExperimentInvalidReferenceError) throw invalidReference(error.message);
      if (error instanceof ExperimentNotFoundError) throw resourceNotFound(error.message);
      if (error instanceof ExperimentConflictError) throw codedConflict(error.code, "Experiment conflict", error.message);
      if (error instanceof ExperimentStateConflictError) throw codedConflict(error.code, "Experiment state conflict", error.message);
      if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict();
      if (error instanceof IdempotencyConflictError) throw idempotencyConflict();
      if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress();
      throw error;
    }
  }
}

function response(result: ExperimentCommandResult): ExperimentCommandResponse {
  return { data: { id: result.id, resourceType: result.resourceType, status: result.status, version: result.aggregateVersion, ...(result.experimentId === undefined ? {} : { experimentId: result.experimentId }), ...(result.runId === undefined ? {} : { runId: result.runId }), ...(result.runNo === undefined ? {} : { runNo: result.runNo }), ...(result.measurementNo === undefined ? {} : { measurementNo: result.measurementNo }), ...(result.learningNo === undefined ? {} : { learningNo: result.learningNo }), ...(result.payloadHash === undefined ? {} : { payloadHash: result.payloadHash }) }, meta: { correlationId: result.correlationId } };
}
function experimentResource(value: Experiment): ExperimentResource { return { id: value.id, hypothesisId: value.hypothesisId, ownerMemberId: value.ownerMemberId, title: value.title, status: value.status, version: value.rowVersion, hypothesisVersion: value.hypothesisVersion, hypothesisSnapshotHash: value.hypothesisSnapshotHash, startedAt: value.startedAt?.toISOString() ?? null, completedAt: value.completedAt?.toISOString() ?? null, cancelledAt: value.cancelledAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function experimentDetail(value: Experiment): ExperimentDetailResource { return { ...experimentResource(value), objective: value.objective, method: value.method, successCriteria: value.successCriteria, failureCriteria: value.failureCriteria, measurementPlan: value.measurementPlan as Record<string, unknown>, hypothesisSnapshot: value.hypothesisSnapshot as Record<string, unknown> | null, cancellationReason: value.cancellationReason }; }
function runResource(value: ExperimentRun): ExperimentRunResource { return { id: value.id, experimentId: value.experimentId, runNo: value.runNo, operatorMemberId: value.operatorMemberId, status: value.status, version: value.rowVersion, startedAt: value.startedAt?.toISOString() ?? null, finishedAt: value.finishedAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function runDetail(value: ExperimentRun): ExperimentRunDetailResource { return { ...runResource(value), executionContext: value.executionContext as Record<string, unknown>, failureReason: value.failureReason, cancellationReason: value.cancellationReason }; }
function measurementResource(value: ExperimentMeasurement): ExperimentMeasurementResource { return { id: value.id, experimentId: value.experimentId, runId: value.runId, measurementNo: value.measurementNo, metricKey: value.metricKey, metricLabel: value.metricLabel, value: value.value, unit: value.unit, observedAt: value.observedAt.toISOString(), recordedByMemberId: value.recordedByMemberId, payloadHash: value.payloadHash, createdAt: value.createdAt.toISOString(), version: 1 }; }
function learningResource(value: ExperimentLearning): ExperimentLearningResource { return { id: value.id, experimentId: value.experimentId, hypothesisId: value.hypothesisId, learningNo: value.learningNo, proposedByMemberId: value.proposedByMemberId, outcome: value.outcome, status: value.status, version: value.rowVersion, experimentSnapshotHash: value.experimentSnapshotHash, submittedAt: value.submittedAt?.toISOString() ?? null, reviewedAt: value.reviewedAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function learningDetail(value: ExperimentLearning): ExperimentLearningDetailResource { return { ...learningResource(value), reviewedByMemberId: value.reviewedByMemberId, statement: value.statement, implication: value.implication, acceptanceReason: value.acceptanceReason, rejectionReason: value.rejectionReason, experimentSnapshot: value.experimentSnapshot as Record<string, unknown> }; }
