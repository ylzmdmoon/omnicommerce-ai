import { Inject, Injectable } from "@nestjs/common";
import type {
  CommerceExecutionProfileCommandResponse,
  CommerceExecutionProfileDetailResource,
  CommerceExecutionProfileListResponse,
  CommerceExecutionProfileReasonRequest,
  CommerceExecutionProfileResource,
  CommerceExecutionProfileResponse,
  CreateCommerceExecutionProfileRequest,
  TenantContext,
  UpdateCommerceExecutionProfileRequest
} from "@omnicommerce/contracts";
import {
  activateCommerceExecutionProfile,
  createCommerceExecutionProfile,
  disableCommerceExecutionProfile,
  ExecutionProfileInvalidReferenceError,
  ExecutionProfileNotFoundError,
  ExecutionProfileStateConflictError,
  ExecutionProfileValidationError,
  getCommerceExecutionProfile,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommerceExecutionProfiles,
  mapExecutionProfileDatabaseError,
  markCommerceExecutionProfileReady,
  OptimisticConcurrencyError,
  rejectCommerceExecutionProfile,
  submitCommerceExecutionProfile,
  type ExecutionProfileCommandResult,
  updateCommerceExecutionProfile
} from "@omnicommerce/database";
import type { CommerceExecutionProfile } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, invalidReference, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }

@Injectable()
export class CommerceExecutionService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}
  async create(t: TenantContext, k: string, i: CreateCommerceExecutionProfileRequest): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => createCommerceExecutionProfile(this.prisma, t, k, i))); }
  async update(t: TenantContext, k: string, id: string, v: number, i: UpdateCommerceExecutionProfileRequest): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => updateCommerceExecutionProfile(this.prisma, t, k, { id, expectedVersion: v, ...i }))); }
  async ready(t: TenantContext, k: string, id: string, v: number): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => markCommerceExecutionProfileReady(this.prisma, t, k, { id, expectedVersion: v }))); }
  async submit(t: TenantContext, k: string, id: string, v: number): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => submitCommerceExecutionProfile(this.prisma, t, k, { id, expectedVersion: v }))); }
  async activate(t: TenantContext, k: string, id: string, v: number, i: CommerceExecutionProfileReasonRequest): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => activateCommerceExecutionProfile(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async reject(t: TenantContext, k: string, id: string, v: number, i: CommerceExecutionProfileReasonRequest): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => rejectCommerceExecutionProfile(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async disable(t: TenantContext, k: string, id: string, v: number, i: CommerceExecutionProfileReasonRequest): Promise<CommerceExecutionProfileCommandResponse> { return command(await this.run(() => disableCommerceExecutionProfile(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async profiles(t: TenantContext, p: PageQuery): Promise<CommerceExecutionProfileListResponse> { const result = await this.run(() => listCommerceExecutionProfiles(this.prisma, t, p)); return { data: result.items.map(profileSummary), meta: { correlationId: t.correlationId, nextCursor: result.nextCursor } }; }
  async profile(t: TenantContext, id: string): Promise<CommerceExecutionProfileResponse> { return { data: profileDetail(await this.run(() => getCommerceExecutionProfile(this.prisma, t, id))), meta: { correlationId: t.correlationId } }; }
  private async run<T>(operation: () => Promise<T>): Promise<T> { try { return await operation(); } catch (raw) { const error = mapExecutionProfileDatabaseError(raw); if (error instanceof ExecutionProfileValidationError) throw validationFailed(error.message); if (error instanceof ExecutionProfileInvalidReferenceError) throw invalidReference(error.message); if (error instanceof ExecutionProfileNotFoundError) throw resourceNotFound(error.message); if (error instanceof ExecutionProfileStateConflictError) throw codedConflict(error.code, "Execution Profile governance conflict", error.message); if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict(); if (error instanceof IdempotencyConflictError) throw idempotencyConflict(); if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress(); throw error; } }
}

function command(value: ExecutionProfileCommandResult): CommerceExecutionProfileCommandResponse { return { data: { id: value.id, resourceType: value.resourceType, status: value.status, version: value.aggregateVersion, contentHash: value.contentHash }, meta: { correlationId: value.correlationId } }; }
function profileSummary(value: CommerceExecutionProfile): CommerceExecutionProfileResource { return { id: value.id, targetKey: value.targetKey, operationKey: value.operationKey, authMode: value.authMode, credentialConfigured: value.credentialRef !== null, status: value.status, version: value.rowVersion, contentHash: value.contentHash, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function profileDetail(value: CommerceExecutionProfile): CommerceExecutionProfileDetailResource { return { ...profileSummary(value), host: value.host, port: 443, path: value.path, requestBuilderKey: value.requestBuilderKey, responseParserKey: value.responseParserKey, requestTimeoutMs: value.requestTimeoutMs, maxRequestBytes: value.maxRequestBytes, maxResponseBytes: value.maxResponseBytes, ownerMemberId: value.ownerMemberId, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, activatedAt: value.activatedAt?.toISOString() ?? null, rejectedAt: value.rejectedAt?.toISOString() ?? null, disabledAt: value.disabledAt?.toISOString() ?? null, disableReason: value.disableReason }; }
