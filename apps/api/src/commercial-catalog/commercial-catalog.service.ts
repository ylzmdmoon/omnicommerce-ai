import { Inject, Injectable } from "@nestjs/common";
import type {
  CommercialCatalogItemDetailResource,
  CommercialCatalogItemListResponse,
  CommercialCatalogItemResource,
  CommercialCatalogItemResponse,
  CommercialCommandResponse,
  CommercialOfferDetailResource,
  CommercialOfferListResponse,
  CommercialOfferResource,
  CommercialOfferResponse,
  CommercialReviewReasonRequest,
  CreateCommercialCatalogItemRequest,
  CreateCommercialOfferRequest,
  TenantContext,
  UpdateCommercialCatalogItemRequest,
  UpdateCommercialOfferRequest
} from "@omnicommerce/contracts";
import {
  activateCommercialCatalogItem,
  approveCommercialOffer,
  archiveCommercialOffer,
  CommercialInvalidReferenceError,
  CommercialNotFoundError,
  CommercialStateConflictError,
  CommercialValidationError,
  createCommercialCatalogItem,
  createCommercialOffer,
  getCommercialCatalogItem,
  getCommercialOffer,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommercialCatalogItems,
  listCommercialOffers,
  mapCommercialDatabaseError,
  markCommercialOfferReady,
  OptimisticConcurrencyError,
  rejectCommercialCatalogItem,
  rejectCommercialOffer,
  retireCommercialCatalogItem,
  submitCommercialCatalogItem,
  submitCommercialOffer,
  type CommercialCommandResult,
  updateCommercialCatalogItem,
  updateCommercialOffer
} from "@omnicommerce/database";
import type { CommerceCatalogItem, CommerceOffer } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, codedUnprocessable, concurrencyConflict, idempotencyConflict, idempotencyInProgress, invalidReference, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }

@Injectable()
export class CommercialCatalogService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}

  async createCatalog(tenant: TenantContext, key: string, expectedVersion: number, input: CreateCommercialCatalogItemRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => createCommercialCatalogItem(this.prisma, tenant, key, { ...input, expectedVersion }))); }
  async updateCatalog(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: UpdateCommercialCatalogItemRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => updateCommercialCatalogItem(this.prisma, tenant, key, { id, expectedVersion, ...input }))); }
  async submitCatalog(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => submitCommercialCatalogItem(this.prisma, tenant, key, { id, expectedVersion }))); }
  async activateCatalog(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommercialReviewReasonRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => activateCommercialCatalogItem(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async rejectCatalog(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommercialReviewReasonRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => rejectCommercialCatalogItem(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async retireCatalog(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => retireCommercialCatalogItem(this.prisma, tenant, key, { id, expectedVersion }))); }
  async catalogs(tenant: TenantContext, page: PageQuery): Promise<CommercialCatalogItemListResponse> { const result = await this.run(() => listCommercialCatalogItems(this.prisma, tenant, page)); return { data: result.items.map(catalogSummary), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async catalog(tenant: TenantContext, id: string): Promise<CommercialCatalogItemResponse> { return { data: catalogDetail(await this.run(() => getCommercialCatalogItem(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  async createOffer(tenant: TenantContext, key: string, expectedVersion: number, input: CreateCommercialOfferRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => createCommercialOffer(this.prisma, tenant, key, { ...input, expectedVersion }))); }
  async updateOffer(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: UpdateCommercialOfferRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => updateCommercialOffer(this.prisma, tenant, key, { id, expectedVersion, ...input }))); }
  async readyOffer(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => markCommercialOfferReady(this.prisma, tenant, key, { id, expectedVersion }))); }
  async submitOffer(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => submitCommercialOffer(this.prisma, tenant, key, { id, expectedVersion }))); }
  async approveOffer(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommercialReviewReasonRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => approveCommercialOffer(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async rejectOffer(tenant: TenantContext, key: string, id: string, expectedVersion: number, input: CommercialReviewReasonRequest): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => rejectCommercialOffer(this.prisma, tenant, key, { id, expectedVersion, reason: input.reason }))); }
  async archiveOffer(tenant: TenantContext, key: string, id: string, expectedVersion: number): Promise<CommercialCommandResponse> { return commandResponse(await this.run(() => archiveCommercialOffer(this.prisma, tenant, key, { id, expectedVersion }))); }
  async offers(tenant: TenantContext, page: PageQuery): Promise<CommercialOfferListResponse> { const result = await this.run(() => listCommercialOffers(this.prisma, tenant, page)); return { data: result.items.map(offerSummary), meta: { correlationId: tenant.correlationId, nextCursor: result.nextCursor } }; }
  async offer(tenant: TenantContext, id: string): Promise<CommercialOfferResponse> { return { data: offerDetail(await this.run(() => getCommercialOffer(this.prisma, tenant, id))), meta: { correlationId: tenant.correlationId } }; }

  private async run<T>(operation: () => Promise<T>): Promise<T> {
    try { return await operation(); }
    catch (raw) {
      const error = mapCommercialDatabaseError(raw);
      if (error instanceof CommercialValidationError) { if (error.code === "VALIDATION_FAILED") throw validationFailed(error.message); throw codedUnprocessable(error.code, "Commercial validation failed", error.message); }
      if (error instanceof CommercialInvalidReferenceError) throw invalidReference(error.message);
      if (error instanceof CommercialNotFoundError) throw resourceNotFound(error.message);
      if (error instanceof CommercialStateConflictError) throw codedConflict(error.code, "Commercial governance conflict", error.message);
      if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict();
      if (error instanceof IdempotencyConflictError) throw idempotencyConflict();
      if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress();
      throw error;
    }
  }
}

function commandResponse(result: CommercialCommandResult): CommercialCommandResponse { return { data: { id: result.id, resourceType: result.resourceType, status: result.status, version: result.aggregateVersion, ...(result.sourceSnapshotHash === undefined ? {} : { sourceSnapshotHash: result.sourceSnapshotHash }), ...(result.catalogSnapshotHash === undefined ? {} : { catalogSnapshotHash: result.catalogSnapshotHash }), ...(result.offerContentHash === undefined ? {} : { offerContentHash: result.offerContentHash }), ...(result.catalogItemId === undefined ? {} : { catalogItemId: result.catalogItemId }) }, meta: { correlationId: result.correlationId } }; }
function catalogSummary(value: CommerceCatalogItem): CommercialCatalogItemResource { return { id: value.id, sourceIntentId: value.sourceIntentId, sourceAdapterRequestId: value.sourceAdapterRequestId, itemType: value.itemType, classificationKey: value.classificationKey, title: value.title, status: value.status, ownerMemberId: value.ownerMemberId, sourceSnapshotHash: value.sourceSnapshotHash, version: value.rowVersion, activatedAt: value.activatedAt?.toISOString() ?? null, retiredAt: value.retiredAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function catalogDetail(value: CommerceCatalogItem): CommercialCatalogItemDetailResource { return { ...catalogSummary(value), description: value.description, specificationSchema: value.specificationSchema as Record<string, unknown>, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, sourceIntentVersion: value.sourceIntentVersion, sourceIntentStatus: value.sourceIntentStatus, sourceIntentSnapshotHash: value.sourceIntentSnapshotHash, sourceAdapterRequestVersion: value.sourceAdapterRequestVersion, sourceAdapterRequestStatus: value.sourceAdapterRequestStatus }; }
function offerSummary(value: CommerceOffer): CommercialOfferResource { return { id: value.id, catalogItemId: value.catalogItemId, offerType: value.offerType, fulfillmentModel: value.fulfillmentModel, title: value.title, summary: value.summary, status: value.status, ownerMemberId: value.ownerMemberId, catalogSnapshotHash: value.catalogSnapshotHash, offerContentHash: value.offerContentHash, version: value.rowVersion, approvedAt: value.approvedAt?.toISOString() ?? null, archivedAt: value.archivedAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function offerDetail(value: CommerceOffer): CommercialOfferDetailResource { return { ...offerSummary(value), scopeOfSupply: value.scopeOfSupply, eligibilityCriteria: value.eligibilityCriteria, serviceLevelTerms: value.serviceLevelTerms, customerResponsibilities: value.customerResponsibilities, providerResponsibilities: value.providerResponsibilities, exclusions: value.exclusions, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, catalogItemVersion: value.catalogItemVersion, catalogItemStatus: value.catalogItemStatus, catalogItemSourceSnapshotHash: value.catalogItemSourceSnapshotHash, catalogItemPayloadHash: value.catalogItemPayloadHash }; }
