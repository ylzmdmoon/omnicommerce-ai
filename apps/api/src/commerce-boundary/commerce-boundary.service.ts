import { Inject, Injectable } from "@nestjs/common";
import type {
  CommerceAdapterRequestListResponse,
  CommerceAdapterRequestResource,
  CommerceAdapterRequestResponse,
  CommerceCommandResponse,
  CommerceIntentListResponse,
  CommerceIntentResource,
  CommerceIntentResponse,
  CommerceReasonRequest,
  CreateCommerceAdapterRequestRequest,
  CreateCommerceIntentRequest,
  TenantContext
} from "@omnicommerce/contracts";
import {
  acceptCommerceAdapterRequest,
  approveCommerceIntent,
  archiveCommerceIntent,
  CommerceInvalidReferenceError,
  CommerceNotFoundError,
  CommerceStateConflictError,
  CommerceValidationError,
  completeCommerceAdapterRequest,
  createCommerceAdapterRequest,
  createCommerceIntent,
  getCommerceAdapterRequest,
  getCommerceIntent,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommerceAdapterRequests,
  listCommerceIntents,
  mapCommerceDatabaseError,
  markCommerceAdapterRequestReady,
  OptimisticConcurrencyError,
  rejectCommerceAdapterRequest,
  rejectCommerceIntent,
  submitCommerceAdapterRequest,
  submitCommerceIntent,
  type CommerceCommandResult
} from "@omnicommerce/database";
import type { CommerceAdapterRequest, CommerceIntent } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, codedUnprocessable, concurrencyConflict, idempotencyConflict, idempotencyInProgress, invalidReference, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }

@Injectable()
export class CommerceBoundaryService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async createIntent(tenant: TenantContext, key: string, expectedVersion: number, input: CreateCommerceIntentRequest): Promise<CommerceCommandResponse> { return response(await this.run(() => createCommerceIntent(this.prisma, tenant, key, { ...input, expectedVersion }))); }
  async submitIntent(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommerceCommandResponse> { return response(await this.run(() => submitCommerceIntent(this.prisma, tenant, key, { id, expectedVersion }))); }
  async approveIntent(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommerceReasonRequest): Promise<CommerceCommandResponse> { return response(await this.run(() => approveCommerceIntent(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async rejectIntent(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommerceReasonRequest): Promise<CommerceCommandResponse> { return response(await this.run(() => rejectCommerceIntent(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async archiveIntent(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommerceCommandResponse> { return response(await this.run(() => archiveCommerceIntent(this.prisma, tenant, key, { id, expectedVersion }))); }
  async intents(tenant: TenantContext, page: PageQuery): Promise<CommerceIntentListResponse> { const result = await this.run(() => listCommerceIntents(this.prisma, tenant, page)); return { data: result.items.map(intentResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async intent(tenant: TenantContext, id: string): Promise<CommerceIntentResponse> { return { data: intentResource(await this.run(() => getCommerceIntent(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  async createAdapter(tenant: TenantContext, key: string, expectedVersion: number, input: CreateCommerceAdapterRequestRequest): Promise<CommerceCommandResponse> { return response(await this.run(() => createCommerceAdapterRequest(this.prisma, tenant, key, { ...input, expectedVersion }))); }
  async readyAdapter(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommerceCommandResponse> { return response(await this.run(() => markCommerceAdapterRequestReady(this.prisma, tenant, key, { id, expectedVersion }))); }
  async submitAdapter(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommerceCommandResponse> { return response(await this.run(() => submitCommerceAdapterRequest(this.prisma, tenant, key, { id, expectedVersion }))); }
  async acceptAdapter(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommerceReasonRequest): Promise<CommerceCommandResponse> { return response(await this.run(() => acceptCommerceAdapterRequest(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async rejectAdapter(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommerceReasonRequest): Promise<CommerceCommandResponse> { return response(await this.run(() => rejectCommerceAdapterRequest(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async completeAdapter(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommerceCommandResponse> { return response(await this.run(() => completeCommerceAdapterRequest(this.prisma, tenant, key, { id, expectedVersion }))); }
  async adapters(tenant: TenantContext, page: PageQuery): Promise<CommerceAdapterRequestListResponse> { const result = await this.run(() => listCommerceAdapterRequests(this.prisma, tenant, page)); return { data: result.items.map(adapterResource), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async adapter(tenant: TenantContext, id: string): Promise<CommerceAdapterRequestResponse> { return { data: adapterResource(await this.run(() => getCommerceAdapterRequest(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (raw) {
      const error = mapCommerceDatabaseError(raw);
      if (error instanceof CommerceValidationError) { if (error.code === "VALIDATION_FAILED") throw validationFailed(error.message); throw codedUnprocessable(error.code, "Commerce validation failed", error.message); }
      if (error instanceof CommerceInvalidReferenceError) throw invalidReference(error.message);
      if (error instanceof CommerceNotFoundError) throw resourceNotFound(error.message);
      if (error instanceof CommerceStateConflictError) throw codedConflict(error.code, "Commerce boundary conflict", error.message);
      if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict();
      if (error instanceof IdempotencyConflictError) throw idempotencyConflict();
      if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress();
      throw error;
    }
  }
}

function response(result: CommerceCommandResult): CommerceCommandResponse { return { data: { id: result.id, resourceType: result.resourceType, status: result.status, version: result.aggregateVersion, ...(result.snapshotHash === undefined ? {} : { snapshotHash: result.snapshotHash }), ...(result.commerceIntentId === undefined ? {} : { commerceIntentId: result.commerceIntentId }) }, meta: { correlationId: result.correlationId } }; }
function intentResource(value: CommerceIntent): CommerceIntentResource { return { id: value.id, sourceLearningId: value.sourceLearningId, sourceExperimentId: value.sourceExperimentId, title: value.title, description: value.description, intentType: value.intentType, status: value.status, ownerMemberId: value.ownerMemberId, approvedByMemberId: value.approvedByMemberId, approvalReason: value.approvalReason, snapshotHash: value.snapshotHash, version: value.rowVersion, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function adapterResource(value: CommerceAdapterRequest): CommerceAdapterRequestResource { return { id: value.id, commerceIntentId: value.commerceIntentId, adapterType: value.adapterType, operationType: value.operationType, requestSchema: value.requestSchema as Record<string, unknown>, status: value.status, requestedByMemberId: value.requestedByMemberId, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, version: value.rowVersion, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
