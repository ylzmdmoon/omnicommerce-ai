import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceCatalogItem,
  type CommerceOffer,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MACHINE_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;
const EVENT_SOURCE = "/omnicommerce/commercial-catalog";

export type CommercialCatalogItemType = "PRODUCT" | "SERVICE" | "HYBRID" | "INTERNAL_CAPABILITY" | "OTHER";
export type CommercialCatalogItemStatus = "DRAFT" | "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "RETIRED";
export type CommercialOfferType = "ONE_TIME" | "SUBSCRIPTION" | "USAGE_BASED" | "PROJECT_BASED" | "FRAMEWORK_AGREEMENT" | "OTHER";
export type CommercialFulfillmentModel = "DIGITAL" | "REMOTE_SERVICE" | "ON_SITE_SERVICE" | "PHYSICAL_DELIVERY" | "HYBRID" | "INTERNAL" | "OTHER";
export type CommercialOfferStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "ARCHIVED";

export interface CreateCommercialCatalogItemInput {
  sourceIntentId: string;
  sourceAdapterRequestId?: string | null;
  expectedVersion: number;
  itemType: CommercialCatalogItemType;
  classificationKey: string;
  title: string;
  description: string;
  specificationSchema: unknown;
  ownerMemberId: string;
}
export interface UpdateCommercialCatalogItemInput {
  id: string;
  expectedVersion: number;
  itemType?: CommercialCatalogItemType;
  classificationKey?: string;
  title?: string;
  description?: string;
  specificationSchema?: unknown;
  ownerMemberId?: string;
}
export interface CreateCommercialOfferInput {
  catalogItemId: string;
  expectedVersion: number;
  offerType: CommercialOfferType;
  fulfillmentModel: CommercialFulfillmentModel;
  title: string;
  summary: string;
  scopeOfSupply: string;
  eligibilityCriteria: string;
  serviceLevelTerms: string;
  customerResponsibilities: string;
  providerResponsibilities: string;
  exclusions: string;
  ownerMemberId: string;
}
export interface UpdateCommercialOfferInput {
  id: string;
  expectedVersion: number;
  offerType?: CommercialOfferType;
  fulfillmentModel?: CommercialFulfillmentModel;
  title?: string;
  summary?: string;
  scopeOfSupply?: string;
  eligibilityCriteria?: string;
  serviceLevelTerms?: string;
  customerResponsibilities?: string;
  providerResponsibilities?: string;
  exclusions?: string;
  ownerMemberId?: string;
}
export interface VersionedCommercialInput { id: string; expectedVersion: number }
export interface ReasonedCommercialInput extends VersionedCommercialInput { reason: string }
export interface CommercialCommandOptions { causationId?: string | null }
export interface CommercialCursorPageInput { limit?: number; cursor?: string }
export interface CommercialCursorPage<T> { items: T[]; nextCursor: string | null }
export type CommercialCommandResult = {
  id: string;
  resourceType: "COMMERCE_CATALOG_ITEM" | "COMMERCE_OFFER";
  status: string;
  aggregateVersion: number;
  correlationId: string;
  sourceSnapshotHash?: string;
  catalogSnapshotHash?: string;
  offerContentHash?: string;
  catalogItemId?: string;
};

export class CommercialValidationError extends Error {
  constructor(message: string, readonly code = "VALIDATION_FAILED") { super(message); this.name = "CommercialValidationError"; }
}
export class CommercialInvalidReferenceError extends Error {
  constructor(message: string) { super(message); this.name = "CommercialInvalidReferenceError"; }
}
export class CommercialNotFoundError extends Error {
  constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "CommercialNotFoundError"; }
}
export class CommercialStateConflictError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "CommercialStateConflictError"; }
}

function assertUuid(value: string, field: string): void { if (!UUID_PATTERN.test(value)) throw new CommercialValidationError(`${field} must be a UUID.`); }
function assertVersion(value: number): void { if (!Number.isSafeInteger(value) || value < 1) throw new CommercialValidationError("expectedVersion must be a positive safe integer."); }
function assertIdempotencyKey(value: string): void { if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new CommercialValidationError("Idempotency-Key must contain 1-128 safe characters."); }
function normalizedText(value: string, field: string, min: number, max: number): string { const normalized = value.normalize("NFKC").trim(); if (normalized.length < min || normalized.length > max) throw new CommercialValidationError(`${field} must contain ${min}-${max} characters.`); return normalized; }
function machineKey(value: string): string { const normalized = value.normalize("NFKC").trim().toLowerCase(); if (!MACHINE_KEY_PATTERN.test(normalized)) throw new CommercialValidationError("classificationKey must use 1-100 lowercase machine-key characters."); return normalized; }
function objectJson(value: unknown, field: string): Prisma.InputJsonObject {
  function walk(item: unknown, depth: number): unknown {
    if (depth > 20) throw new CommercialValidationError(`${field} exceeds the maximum nesting depth.`);
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, depth + 1));
    if (typeof item === "object") return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([left], [right]) => left.localeCompare(right)).map(([key, entry]) => { if (entry === undefined) throw new CommercialValidationError(`${field} cannot contain undefined.`); return [key, walk(entry, depth + 1)]; }));
    throw new CommercialValidationError(`${field} must be valid JSON.`);
  }
  const result = walk(value, 0);
  if (result === null || Array.isArray(result) || typeof result !== "object") throw new CommercialValidationError(`${field} must be a JSON object.`);
  return result as Prisma.InputJsonObject;
}
function options(value: CommercialCommandOptions): { causationId?: string | null } { return value.causationId === undefined ? {} : { causationId: value.causationId }; }
function isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"; }
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }

async function activeMember(transaction: Prisma.TransactionClient, organizationId: string, memberId: string): Promise<void> {
  const member = await transaction.organizationMember.findFirst({ where: { id: memberId, organizationId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new CommercialInvalidReferenceError("An ACTIVE Organization Member was not found.");
}
async function actorMember(transaction: Prisma.TransactionClient, tenant: TenantContext): Promise<string> {
  if (tenant.actorId === null) throw new CommercialValidationError("A human organization member is required for this command.");
  const member = await transaction.organizationMember.findFirst({ where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new CommercialInvalidReferenceError("The actor is not an ACTIVE member of the organization.");
  return member.id;
}
async function lockCatalog(transaction: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceCatalogItem | null> {
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_catalog_item WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? transaction.commerceCatalogItem.findFirst({ where: { id, organizationId } }) : null;
}
async function lockOfferAfterCatalog(transaction: Prisma.TransactionClient, organizationId: string, id: string): Promise<{ catalog: CommerceCatalogItem; offer: CommerceOffer } | null> {
  const reference = await transaction.commerceOffer.findFirst({ where: { id, organizationId }, select: { catalogItemId: true } });
  if (reference === null) return null;
  const catalog = await lockCatalog(transaction, organizationId, reference.catalogItemId);
  if (catalog === null) return null;
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_offer WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  if (rows.length !== 1) return null;
  const offer = await transaction.commerceOffer.findFirst({ where: { id, organizationId } });
  return offer === null ? null : { catalog, offer };
}
function catalogHash(value: CommerceCatalogItem): string {
  return canonicalJsonHash({ id: value.id, sourceIntentId: value.sourceIntentId, sourceIntentVersion: value.sourceIntentVersion, sourceIntentStatus: value.sourceIntentStatus, sourceIntentSnapshotHash: value.sourceIntentSnapshotHash, sourceAdapterRequestId: value.sourceAdapterRequestId, sourceAdapterRequestVersion: value.sourceAdapterRequestVersion, sourceAdapterRequestStatus: value.sourceAdapterRequestStatus, itemType: value.itemType, classificationKey: value.classificationKey, title: value.title, description: value.description, specificationSchema: value.specificationSchema, ownerMemberId: value.ownerMemberId, sourceSnapshotHash: value.sourceSnapshotHash, status: value.status, aggregateVersion: value.rowVersion, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, activatedAt: iso(value.activatedAt), retiredAt: iso(value.retiredAt) });
}
function offerContent(value: Pick<CommerceOffer, "offerType" | "fulfillmentModel" | "title" | "summary" | "scopeOfSupply" | "eligibilityCriteria" | "serviceLevelTerms" | "customerResponsibilities" | "providerResponsibilities" | "exclusions" | "ownerMemberId">): Record<string, unknown> {
  return { offerType: value.offerType, fulfillmentModel: value.fulfillmentModel, title: value.title, summary: value.summary, scopeOfSupply: value.scopeOfSupply, eligibilityCriteria: value.eligibilityCriteria, serviceLevelTerms: value.serviceLevelTerms, customerResponsibilities: value.customerResponsibilities, providerResponsibilities: value.providerResponsibilities, exclusions: value.exclusions, ownerMemberId: value.ownerMemberId };
}
function offerHash(value: CommerceOffer): string {
  return canonicalJsonHash({ id: value.id, catalogItemId: value.catalogItemId, catalogItemVersion: value.catalogItemVersion, catalogItemStatus: value.catalogItemStatus, catalogItemSourceSnapshotHash: value.catalogItemSourceSnapshotHash, catalogItemPayloadHash: value.catalogItemPayloadHash, catalogSnapshotHash: value.catalogSnapshotHash, offerContentHash: value.offerContentHash, ...offerContent(value), status: value.status, aggregateVersion: value.rowVersion, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, approvedAt: iso(value.approvedAt), archivedAt: iso(value.archivedAt) });
}
async function currentCatalogRevisionHash(transaction: Prisma.TransactionClient, catalog: CommerceCatalogItem): Promise<string> {
  const revision = await transaction.entityRevision.findUnique({ where: { organizationId_entityType_entityId_entityVersion: { organizationId: catalog.organizationId, entityType: "COMMERCE_CATALOG_ITEM", entityId: catalog.id, entityVersion: catalog.rowVersion } }, select: { payloadHash: true } });
  if (revision === null) throw new CommercialInvalidReferenceError("Commercial Catalog Item revision history was not found.");
  return revision.payloadHash;
}
async function assertCatalogSnapshotCurrent(transaction: Prisma.TransactionClient, catalog: CommerceCatalogItem, offer: CommerceOffer): Promise<void> {
  if (catalog.status !== "ACTIVE") throw new CommercialStateConflictError("COMMERCE_OFFER_CATALOG_NOT_ACTIVE", "Commercial Offer requires an ACTIVE Catalog Item.");
  const payloadHash = await currentCatalogRevisionHash(transaction, catalog);
  if (catalog.rowVersion !== offer.catalogItemVersion || catalog.sourceSnapshotHash !== offer.catalogItemSourceSnapshotHash || payloadHash !== offer.catalogItemPayloadHash) throw new CommercialStateConflictError("COMMERCE_OFFER_CATALOG_STALE", "Commercial Offer Catalog snapshot is stale.");
}

export async function createCommercialCatalogItem(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateCommercialCatalogItemInput, commandOptions: CommercialCommandOptions = {}): Promise<CommercialCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.sourceIntentId, "sourceIntentId"); if (input.sourceAdapterRequestId != null) assertUuid(input.sourceAdapterRequestId, "sourceAdapterRequestId"); assertUuid(input.ownerMemberId, "ownerMemberId"); assertVersion(input.expectedVersion);
  const itemTypes = new Set<CommercialCatalogItemType>(["PRODUCT", "SERVICE", "HYBRID", "INTERNAL_CAPABILITY", "OTHER"]); if (!itemTypes.has(input.itemType)) throw new CommercialValidationError("itemType is invalid.");
  const request = { sourceIntentId: input.sourceIntentId, sourceAdapterRequestId: input.sourceAdapterRequestId ?? null, expectedVersion: input.expectedVersion, itemType: input.itemType, classificationKey: machineKey(input.classificationKey), title: normalizedText(input.title, "title", 1, 200), description: normalizedText(input.description, "description", 20, 8000), specificationSchema: objectJson(input.specificationSchema, "specificationSchema"), ownerMemberId: input.ownerMemberId };
  const id = randomUUID(); let sourceSnapshotHash = ""; let revisionHash = "";
  const response: CommercialCommandResult = { id, resourceType: "COMMERCE_CATALOG_ITEM", status: "DRAFT", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "commerce.catalog.item.create", idempotencyKey, request, responseStatus: 201, ...options(commandOptions),
    audit: () => ({ action: "COMMERCE_CATALOG_ITEM_CREATED", resourceType: "COMMERCE_CATALOG_ITEM", resourceId: id, summary: { status: "DRAFT", aggregateVersion: 1 } }),
    revision: () => ({ entityType: "COMMERCE_CATALOG_ITEM", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", status: "DRAFT" } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.catalog.item.created.v1", subject: `commerce-catalog-item/${id}`, aggregateType: "COMMERCE_CATALOG_ITEM", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, sourceIntentId: request.sourceIntentId, itemType: request.itemType, status: "DRAFT", aggregateVersion: 1, sourceSnapshotHash } }),
    execute: async (transaction) => {
      const intentRows = await transaction.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_intent WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${request.sourceIntentId}::uuid FOR UPDATE`;
      if (intentRows.length !== 1) throw new CommercialInvalidReferenceError("Approved Commerce Intent was not found.");
      const intent = await transaction.commerceIntent.findFirst({ where: { id: request.sourceIntentId, organizationId: tenant.organizationId } });
      if (intent === null) throw new CommercialInvalidReferenceError("Approved Commerce Intent was not found.");
      if (intent.rowVersion !== request.expectedVersion) throw new OptimisticConcurrencyError();
      if (intent.status !== "APPROVED") throw new CommercialStateConflictError("COMMERCE_CATALOG_INTENT_NOT_APPROVED", "Commercial Catalog Item requires an APPROVED Commerce Intent.");
      let adapter: { id: string; rowVersion: number; status: "COMPLETED" } | null = null;
      if (request.sourceAdapterRequestId !== null) {
        const adapterRows = await transaction.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_adapter_request WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${request.sourceAdapterRequestId}::uuid FOR UPDATE`;
        if (adapterRows.length !== 1) throw new CommercialInvalidReferenceError("Completed Commerce Adapter Request was not found.");
        const value = await transaction.commerceAdapterRequest.findFirst({ where: { id: request.sourceAdapterRequestId, organizationId: tenant.organizationId } });
        if (value === null || value.commerceIntentId !== intent.id) throw new CommercialInvalidReferenceError("Commerce Adapter Request does not belong to the source Intent.");
        if (value.status !== "COMPLETED") throw new CommercialStateConflictError("COMMERCE_CATALOG_ADAPTER_NOT_COMPLETED", "Optional Commerce Adapter Request must be COMPLETED.");
        adapter = { id: value.id, rowVersion: value.rowVersion, status: "COMPLETED" };
      }
      await activeMember(transaction, tenant.organizationId, request.ownerMemberId);
      const snapshot = { sourceIntentId: intent.id, sourceIntentVersion: intent.rowVersion, sourceIntentStatus: intent.status, sourceIntentSnapshotHash: intent.snapshotHash, sourceAdapterRequestId: adapter?.id ?? null, sourceAdapterRequestVersion: adapter?.rowVersion ?? null, sourceAdapterRequestStatus: adapter?.status ?? null };
      sourceSnapshotHash = canonicalJsonHash(snapshot); response.sourceSnapshotHash = sourceSnapshotHash;
      const created = await transaction.commerceCatalogItem.create({ data: { id, organizationId: tenant.organizationId, ...snapshot, itemType: request.itemType, classificationKey: request.classificationKey, title: request.title, description: request.description, specificationSchema: request.specificationSchema, ownerMemberId: request.ownerMemberId, sourceSnapshotHash } });
      revisionHash = catalogHash(created);
      return response;
    }
  }).catch((error) => { throw mapCommercialDatabaseError(error); });
}

export async function updateCommercialCatalogItem(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: UpdateCommercialCatalogItemInput, commandOptions: CommercialCommandOptions = {}): Promise<CommercialCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "catalogItemId"); assertVersion(input.expectedVersion); if (input.ownerMemberId !== undefined) assertUuid(input.ownerMemberId, "ownerMemberId");
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(input.itemType === undefined ? {} : { itemType: input.itemType }), ...(input.classificationKey === undefined ? {} : { classificationKey: machineKey(input.classificationKey) }), ...(input.title === undefined ? {} : { title: normalizedText(input.title, "title", 1, 200) }), ...(input.description === undefined ? {} : { description: normalizedText(input.description, "description", 20, 8000) }), ...(input.specificationSchema === undefined ? {} : { specificationSchema: objectJson(input.specificationSchema, "specificationSchema") }), ...(input.ownerMemberId === undefined ? {} : { ownerMemberId: input.ownerMemberId }) };
  if (Object.keys(request).length === 2) throw new CommercialValidationError("At least one mutable Commercial Catalog Item field is required.");
  let sourceIntentId = ""; let itemType: CommercialCatalogItemType = "OTHER"; let sourceSnapshotHash = ""; let revisionHash = "";
  const response: CommercialCommandResult = { id: input.id, resourceType: "COMMERCE_CATALOG_ITEM", status: "DRAFT", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "commerce.catalog.item.update", idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "COMMERCE_CATALOG_ITEM_UPDATED", resourceType: "COMMERCE_CATALOG_ITEM", resourceId: input.id, summary: { status: "DRAFT", aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "COMMERCE_CATALOG_ITEM", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { operation: "UPDATE", status: "DRAFT" } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.catalog.item.updated.v1", subject: `commerce-catalog-item/${input.id}`, aggregateType: "COMMERCE_CATALOG_ITEM", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, sourceIntentId, itemType, status: "DRAFT", aggregateVersion: response.aggregateVersion, sourceSnapshotHash } }),
    execute: async (transaction) => {
      const current = await lockCatalog(transaction, tenant.organizationId, input.id); if (current === null) throw new CommercialNotFoundError("Commercial Catalog Item");
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (current.status !== "DRAFT") throw new CommercialStateConflictError("COMMERCE_CATALOG_NOT_DRAFT", "Only DRAFT Commercial Catalog Items can be updated.");
      if (request.ownerMemberId !== undefined) await activeMember(transaction, tenant.organizationId, request.ownerMemberId);
      const next = { itemType: request.itemType ?? current.itemType, classificationKey: request.classificationKey ?? current.classificationKey, title: request.title ?? current.title, description: request.description ?? current.description, specificationSchema: request.specificationSchema ?? current.specificationSchema as Prisma.InputJsonObject, ownerMemberId: request.ownerMemberId ?? current.ownerMemberId };
      const changed = await transaction.commerceCatalogItem.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: "DRAFT", rowVersion: input.expectedVersion }, data: { ...next, rowVersion: { increment: 1 } } }); if (changed.count !== 1) throw new OptimisticConcurrencyError();
      const updated = await transaction.commerceCatalogItem.findFirstOrThrow({ where: { id: input.id, organizationId: tenant.organizationId } });
      sourceIntentId = updated.sourceIntentId; itemType = updated.itemType; sourceSnapshotHash = updated.sourceSnapshotHash; response.sourceSnapshotHash = sourceSnapshotHash; revisionHash = catalogHash(updated);
      return response;
    }
  }).catch((error) => { throw mapCommercialDatabaseError(error); });
}

type CatalogTransition = "SUBMIT" | "ACTIVATE" | "REJECT" | "RETIRE";
async function transitionCatalog(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: CatalogTransition, input: VersionedCommercialInput | ReasonedCommercialInput, commandOptions: CommercialCommandOptions = {}): Promise<CommercialCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "catalogItemId"); assertVersion(input.expectedVersion);
  const reason = kind === "ACTIVATE" || kind === "REJECT" ? normalizedText((input as ReasonedCommercialInput).reason, "reason", 1, 2000) : null;
  const target: CommercialCatalogItemStatus = kind === "SUBMIT" ? "PENDING_REVIEW" : kind === "ACTIVATE" ? "ACTIVE" : kind === "REJECT" ? "REJECTED" : "RETIRED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let sourceIntentId = ""; let itemType: CommercialCatalogItemType = "OTHER"; let sourceSnapshotHash = ""; let revisionHash = "";
  const response: CommercialCommandResult = { id: input.id, resourceType: "COMMERCE_CATALOG_ITEM", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `commerce.catalog.item.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "COMMERCE_CATALOG_ITEM_STATUS_CHANGED", resourceType: "COMMERCE_CATALOG_ITEM", resourceId: input.id, summary: { previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "COMMERCE_CATALOG_ITEM", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.catalog.item.status.changed.v1", subject: `commerce-catalog-item/${input.id}`, aggregateType: "COMMERCE_CATALOG_ITEM", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, sourceIntentId, itemType, status: target, aggregateVersion: response.aggregateVersion, sourceSnapshotHash } }),
    execute: async (transaction) => {
      const current = await lockCatalog(transaction, tenant.organizationId, input.id); if (current === null) throw new CommercialNotFoundError("Commercial Catalog Item");
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); previousStatus = current.status;
      const valid = (kind === "SUBMIT" && current.status === "DRAFT") || ((kind === "ACTIVATE" || kind === "REJECT") && current.status === "PENDING_REVIEW") || (kind === "RETIRE" && current.status === "ACTIVE");
      if (!valid) throw new CommercialStateConflictError("COMMERCE_CATALOG_STATE_CONFLICT", `Commercial Catalog Item cannot transition from ${current.status} to ${target}.`);
      if (kind === "RETIRE") {
        const openOffer = await transaction.commerceOffer.findFirst({
          where: {
            organizationId: tenant.organizationId,
            catalogItemId: current.id,
            status: { in: ["DRAFT", "READY", "PENDING_REVIEW", "APPROVED"] }
          },
          select: { id: true }
        });
        if (openOffer !== null) throw new CommercialStateConflictError("COMMERCE_CATALOG_HAS_OPEN_OFFERS", "Commercial Catalog Item cannot be retired while an open Offer exists.");
      }
      const reviewer = kind === "ACTIVATE" || kind === "REJECT" ? await actorMember(transaction, tenant) : null; const now = new Date();
      const changed = await transaction.commerceCatalogItem.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: current.status, rowVersion: input.expectedVersion }, data: { status: target, rowVersion: { increment: 1 }, ...(reviewer === null ? {} : { reviewedByMemberId: reviewer, reviewReason: reason }), ...(kind === "ACTIVATE" ? { activatedAt: now } : {}), ...(kind === "RETIRE" ? { retiredAt: now } : {}) } }); if (changed.count !== 1) throw new OptimisticConcurrencyError();
      const updated = await transaction.commerceCatalogItem.findFirstOrThrow({ where: { id: input.id, organizationId: tenant.organizationId } });
      sourceIntentId = updated.sourceIntentId; itemType = updated.itemType; sourceSnapshotHash = updated.sourceSnapshotHash; response.sourceSnapshotHash = sourceSnapshotHash; revisionHash = catalogHash(updated);
      return response;
    }
  }).catch((error) => { throw mapCommercialDatabaseError(error); });
}
export const submitCommercialCatalogItem = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionCatalog(p, t, k, "SUBMIT", i, o);
export const activateCommercialCatalogItem = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionCatalog(p, t, k, "ACTIVATE", i, o);
export const rejectCommercialCatalogItem = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionCatalog(p, t, k, "REJECT", i, o);
export const retireCommercialCatalogItem = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionCatalog(p, t, k, "RETIRE", i, o);

function normalizeOfferInput(input: Omit<CreateCommercialOfferInput, "catalogItemId" | "expectedVersion">): Omit<CreateCommercialOfferInput, "catalogItemId" | "expectedVersion"> {
  const offerTypes = new Set<CommercialOfferType>(["ONE_TIME", "SUBSCRIPTION", "USAGE_BASED", "PROJECT_BASED", "FRAMEWORK_AGREEMENT", "OTHER"]); if (!offerTypes.has(input.offerType)) throw new CommercialValidationError("offerType is invalid.");
  const models = new Set<CommercialFulfillmentModel>(["DIGITAL", "REMOTE_SERVICE", "ON_SITE_SERVICE", "PHYSICAL_DELIVERY", "HYBRID", "INTERNAL", "OTHER"]); if (!models.has(input.fulfillmentModel)) throw new CommercialValidationError("fulfillmentModel is invalid.");
  assertUuid(input.ownerMemberId, "ownerMemberId");
  return { offerType: input.offerType, fulfillmentModel: input.fulfillmentModel, title: normalizedText(input.title, "title", 1, 200), summary: normalizedText(input.summary, "summary", 20, 4000), scopeOfSupply: normalizedText(input.scopeOfSupply, "scopeOfSupply", 20, 8000), eligibilityCriteria: normalizedText(input.eligibilityCriteria, "eligibilityCriteria", 20, 4000), serviceLevelTerms: normalizedText(input.serviceLevelTerms, "serviceLevelTerms", 20, 8000), customerResponsibilities: normalizedText(input.customerResponsibilities, "customerResponsibilities", 20, 8000), providerResponsibilities: normalizedText(input.providerResponsibilities, "providerResponsibilities", 20, 8000), exclusions: normalizedText(input.exclusions, "exclusions", 20, 8000), ownerMemberId: input.ownerMemberId };
}

export async function createCommercialOffer(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateCommercialOfferInput, commandOptions: CommercialCommandOptions = {}): Promise<CommercialCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.catalogItemId, "catalogItemId"); assertVersion(input.expectedVersion);
  const normalized = normalizeOfferInput(input); const request = { catalogItemId: input.catalogItemId, expectedVersion: input.expectedVersion, ...normalized };
  const id = randomUUID(); let catalogSnapshotHash = ""; let offerContentHash = ""; let revisionHash = "";
  const response: CommercialCommandResult = { id, resourceType: "COMMERCE_OFFER", status: "DRAFT", aggregateVersion: 1, correlationId: tenant.correlationId, catalogItemId: input.catalogItemId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "commerce.offer.create", idempotencyKey, request, responseStatus: 201, ...options(commandOptions),
    audit: () => ({ action: "COMMERCE_OFFER_CREATED", resourceType: "COMMERCE_OFFER", resourceId: id, summary: { catalogItemId: request.catalogItemId, status: "DRAFT", aggregateVersion: 1 } }),
    revision: () => ({ entityType: "COMMERCE_OFFER", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", status: "DRAFT" } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.offer.created.v1", subject: `commerce-offer/${id}`, aggregateType: "COMMERCE_OFFER", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, catalogItemId: request.catalogItemId, offerType: request.offerType, fulfillmentModel: request.fulfillmentModel, status: "DRAFT", aggregateVersion: 1, catalogSnapshotHash, offerContentHash } }),
    execute: async (transaction) => {
      const catalog = await lockCatalog(transaction, tenant.organizationId, request.catalogItemId); if (catalog === null) throw new CommercialInvalidReferenceError("ACTIVE Commercial Catalog Item was not found.");
      if (catalog.rowVersion !== request.expectedVersion) throw new OptimisticConcurrencyError();
      if (catalog.status !== "ACTIVE") throw new CommercialStateConflictError("COMMERCE_OFFER_CATALOG_NOT_ACTIVE", "Commercial Offer requires an ACTIVE Catalog Item.");
      await activeMember(transaction, tenant.organizationId, request.ownerMemberId);
      const catalogItemPayloadHash = await currentCatalogRevisionHash(transaction, catalog);
      const snapshot = { catalogItemId: catalog.id, catalogItemVersion: catalog.rowVersion, catalogItemStatus: catalog.status, catalogItemSourceSnapshotHash: catalog.sourceSnapshotHash, catalogItemPayloadHash };
      catalogSnapshotHash = canonicalJsonHash(snapshot); offerContentHash = canonicalJsonHash(offerContent(request as unknown as CommerceOffer)); response.catalogSnapshotHash = catalogSnapshotHash; response.offerContentHash = offerContentHash;
      const created = await transaction.commerceOffer.create({ data: { id, organizationId: tenant.organizationId, ...snapshot, ...normalized, catalogSnapshotHash, offerContentHash } }); revisionHash = offerHash(created);
      return response;
    }
  }).catch((error) => { throw mapCommercialDatabaseError(error); });
}

export async function updateCommercialOffer(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: UpdateCommercialOfferInput, commandOptions: CommercialCommandOptions = {}): Promise<CommercialCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "offerId"); assertVersion(input.expectedVersion); if (input.ownerMemberId !== undefined) assertUuid(input.ownerMemberId, "ownerMemberId");
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(input.offerType === undefined ? {} : { offerType: input.offerType }), ...(input.fulfillmentModel === undefined ? {} : { fulfillmentModel: input.fulfillmentModel }), ...(input.title === undefined ? {} : { title: normalizedText(input.title, "title", 1, 200) }), ...(input.summary === undefined ? {} : { summary: normalizedText(input.summary, "summary", 20, 4000) }), ...(input.scopeOfSupply === undefined ? {} : { scopeOfSupply: normalizedText(input.scopeOfSupply, "scopeOfSupply", 20, 8000) }), ...(input.eligibilityCriteria === undefined ? {} : { eligibilityCriteria: normalizedText(input.eligibilityCriteria, "eligibilityCriteria", 20, 4000) }), ...(input.serviceLevelTerms === undefined ? {} : { serviceLevelTerms: normalizedText(input.serviceLevelTerms, "serviceLevelTerms", 20, 8000) }), ...(input.customerResponsibilities === undefined ? {} : { customerResponsibilities: normalizedText(input.customerResponsibilities, "customerResponsibilities", 20, 8000) }), ...(input.providerResponsibilities === undefined ? {} : { providerResponsibilities: normalizedText(input.providerResponsibilities, "providerResponsibilities", 20, 8000) }), ...(input.exclusions === undefined ? {} : { exclusions: normalizedText(input.exclusions, "exclusions", 20, 8000) }), ...(input.ownerMemberId === undefined ? {} : { ownerMemberId: input.ownerMemberId }) };
  if (Object.keys(request).length === 2) throw new CommercialValidationError("At least one mutable Commercial Offer field is required.");
  let catalogItemId = ""; let offerType: CommercialOfferType = "OTHER"; let fulfillmentModel: CommercialFulfillmentModel = "OTHER"; let catalogSnapshotHash = ""; let offerContentHash = ""; let revisionHash = "";
  const response: CommercialCommandResult = { id: input.id, resourceType: "COMMERCE_OFFER", status: "DRAFT", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "commerce.offer.update", idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "COMMERCE_OFFER_UPDATED", resourceType: "COMMERCE_OFFER", resourceId: input.id, summary: { catalogItemId, status: "DRAFT", aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "COMMERCE_OFFER", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { operation: "UPDATE", status: "DRAFT" } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.offer.updated.v1", subject: `commerce-offer/${input.id}`, aggregateType: "COMMERCE_OFFER", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, catalogItemId, offerType, fulfillmentModel, status: "DRAFT", aggregateVersion: response.aggregateVersion, catalogSnapshotHash, offerContentHash } }),
    execute: async (transaction) => {
      const locked = await lockOfferAfterCatalog(transaction, tenant.organizationId, input.id); if (locked === null) throw new CommercialNotFoundError("Commercial Offer"); const { offer: current } = locked;
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (current.status !== "DRAFT") throw new CommercialStateConflictError("COMMERCE_OFFER_NOT_DRAFT", "Only DRAFT Commercial Offers can be updated.");
      if (request.ownerMemberId !== undefined) await activeMember(transaction, tenant.organizationId, request.ownerMemberId);
      if (request.offerType !== undefined && !new Set<CommercialOfferType>(["ONE_TIME", "SUBSCRIPTION", "USAGE_BASED", "PROJECT_BASED", "FRAMEWORK_AGREEMENT", "OTHER"]).has(request.offerType)) throw new CommercialValidationError("offerType is invalid.");
      if (request.fulfillmentModel !== undefined && !new Set<CommercialFulfillmentModel>(["DIGITAL", "REMOTE_SERVICE", "ON_SITE_SERVICE", "PHYSICAL_DELIVERY", "HYBRID", "INTERNAL", "OTHER"]).has(request.fulfillmentModel)) throw new CommercialValidationError("fulfillmentModel is invalid.");
      const next = { offerType: request.offerType ?? current.offerType, fulfillmentModel: request.fulfillmentModel ?? current.fulfillmentModel, title: request.title ?? current.title, summary: request.summary ?? current.summary, scopeOfSupply: request.scopeOfSupply ?? current.scopeOfSupply, eligibilityCriteria: request.eligibilityCriteria ?? current.eligibilityCriteria, serviceLevelTerms: request.serviceLevelTerms ?? current.serviceLevelTerms, customerResponsibilities: request.customerResponsibilities ?? current.customerResponsibilities, providerResponsibilities: request.providerResponsibilities ?? current.providerResponsibilities, exclusions: request.exclusions ?? current.exclusions, ownerMemberId: request.ownerMemberId ?? current.ownerMemberId };
      offerContentHash = canonicalJsonHash(next); const changed = await transaction.commerceOffer.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: "DRAFT", rowVersion: input.expectedVersion }, data: { ...next, offerContentHash, rowVersion: { increment: 1 } } }); if (changed.count !== 1) throw new OptimisticConcurrencyError();
      const updated = await transaction.commerceOffer.findFirstOrThrow({ where: { id: input.id, organizationId: tenant.organizationId } }); catalogItemId = updated.catalogItemId; offerType = updated.offerType; fulfillmentModel = updated.fulfillmentModel; catalogSnapshotHash = updated.catalogSnapshotHash; response.catalogItemId = catalogItemId; response.catalogSnapshotHash = catalogSnapshotHash; response.offerContentHash = offerContentHash; revisionHash = offerHash(updated);
      return response;
    }
  }).catch((error) => { throw mapCommercialDatabaseError(error); });
}

type OfferTransition = "READY" | "SUBMIT" | "APPROVE" | "REJECT" | "ARCHIVE";
async function transitionOffer(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: OfferTransition, input: VersionedCommercialInput | ReasonedCommercialInput, commandOptions: CommercialCommandOptions = {}): Promise<CommercialCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "offerId"); assertVersion(input.expectedVersion);
  const reason = kind === "APPROVE" || kind === "REJECT" ? normalizedText((input as ReasonedCommercialInput).reason, "reason", 1, 2000) : null;
  const target: CommercialOfferStatus = kind === "READY" ? "READY" : kind === "SUBMIT" ? "PENDING_REVIEW" : kind === "APPROVE" ? "APPROVED" : kind === "REJECT" ? "REJECTED" : "ARCHIVED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let catalogItemId = ""; let offerType: CommercialOfferType = "OTHER"; let fulfillmentModel: CommercialFulfillmentModel = "OTHER"; let catalogSnapshotHash = ""; let offerContentHash = ""; let revisionHash = "";
  const response: CommercialCommandResult = { id: input.id, resourceType: "COMMERCE_OFFER", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `commerce.offer.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...options(commandOptions),
    audit: () => ({ action: "COMMERCE_OFFER_STATUS_CHANGED", resourceType: "COMMERCE_OFFER", resourceId: input.id, summary: { catalogItemId, previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "COMMERCE_OFFER", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.offer.status.changed.v1", subject: `commerce-offer/${input.id}`, aggregateType: "COMMERCE_OFFER", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, catalogItemId, offerType, fulfillmentModel, status: target, aggregateVersion: response.aggregateVersion, catalogSnapshotHash, offerContentHash } }),
    execute: async (transaction) => {
      const locked = await lockOfferAfterCatalog(transaction, tenant.organizationId, input.id); if (locked === null) throw new CommercialNotFoundError("Commercial Offer"); const { catalog, offer: current } = locked;
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); previousStatus = current.status;
      const valid = (kind === "READY" && current.status === "DRAFT") || (kind === "SUBMIT" && current.status === "READY") || ((kind === "APPROVE" || kind === "REJECT") && current.status === "PENDING_REVIEW") || (kind === "ARCHIVE" && current.status === "APPROVED");
      if (!valid) throw new CommercialStateConflictError("COMMERCE_OFFER_STATE_CONFLICT", `Commercial Offer cannot transition from ${current.status} to ${target}.`);
      if (["READY", "SUBMIT", "APPROVE"].includes(kind)) await assertCatalogSnapshotCurrent(transaction, catalog, current);
      const reviewer = kind === "APPROVE" || kind === "REJECT" ? await actorMember(transaction, tenant) : null; const now = new Date();
      const changed = await transaction.commerceOffer.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: current.status, rowVersion: input.expectedVersion }, data: { status: target, rowVersion: { increment: 1 }, ...(reviewer === null ? {} : { reviewedByMemberId: reviewer, reviewReason: reason }), ...(kind === "APPROVE" ? { approvedAt: now } : {}), ...(kind === "ARCHIVE" ? { archivedAt: now } : {}) } }); if (changed.count !== 1) throw new OptimisticConcurrencyError();
      const updated = await transaction.commerceOffer.findFirstOrThrow({ where: { id: input.id, organizationId: tenant.organizationId } }); catalogItemId = updated.catalogItemId; offerType = updated.offerType; fulfillmentModel = updated.fulfillmentModel; catalogSnapshotHash = updated.catalogSnapshotHash; offerContentHash = updated.offerContentHash; response.catalogItemId = catalogItemId; response.catalogSnapshotHash = catalogSnapshotHash; response.offerContentHash = offerContentHash; revisionHash = offerHash(updated);
      return response;
    }
  }).catch((error) => { throw mapCommercialDatabaseError(error); });
}
export const markCommercialOfferReady = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionOffer(p, t, k, "READY", i, o);
export const submitCommercialOffer = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionOffer(p, t, k, "SUBMIT", i, o);
export const approveCommercialOffer = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionOffer(p, t, k, "APPROVE", i, o);
export const rejectCommercialOffer = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionOffer(p, t, k, "REJECT", i, o);
export const archiveCommercialOffer = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommercialInput, o: CommercialCommandOptions = {}): Promise<CommercialCommandResult> => transitionOffer(p, t, k, "ARCHIVE", i, o);

type Cursor = { createdAt: string; id: string };
function pageLimit(value?: number): number { const result = value ?? 50; if (!Number.isInteger(result) || result < 1 || result > 100) throw new CommercialValidationError("limit must be an integer from 1 to 100."); return result; }
function encodeCursor(value: { createdAt: Date; id: string }): string { return Buffer.from(JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id }), "utf8").toString("base64url"); }
function decodeCursor(value?: string): Cursor | null { if (value === undefined) return null; try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor; if (!UUID_PATTERN.test(parsed.id) || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error(); return parsed; } catch { throw new CommercialValidationError("cursor is invalid."); } }
function cursorWhere(cursor: Cursor | null): { OR?: Array<{ createdAt: { gt: Date } } | { createdAt: Date; id: { gt: string } }> } { return cursor === null ? {} : { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] }; }
function pageRows<T extends { createdAt: Date; id: string }>(rows: T[], limit: number): CommercialCursorPage<T> { const hasNext = rows.length > limit; const items = hasNext ? rows.slice(0, limit) : rows; const last = items.at(-1); return { items, nextCursor: hasNext && last ? encodeCursor(last) : null }; }

export async function listCommercialCatalogItems(prisma: PrismaClient, tenant: TenantContext, page: CommercialCursorPageInput = {}): Promise<CommercialCursorPage<CommerceCatalogItem>> { const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => pageRows(await tx.commerceCatalogItem.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit)); }
export async function getCommercialCatalogItem(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceCatalogItem> { assertUuid(id, "catalogItemId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceCatalogItem.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (row === null) throw new CommercialNotFoundError("Commercial Catalog Item"); return row; }); }
export async function listCommercialOffers(prisma: PrismaClient, tenant: TenantContext, page: CommercialCursorPageInput = {}): Promise<CommercialCursorPage<CommerceOffer>> { const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => pageRows(await tx.commerceOffer.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit)); }
export async function getCommercialOffer(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceOffer> { assertUuid(id, "offerId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceOffer.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (row === null) throw new CommercialNotFoundError("Commercial Offer"); return row; }); }

export function mapCommercialDatabaseError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError();
  if (message.includes("CATALOG_INITIAL_STATE_INVALID")) return new CommercialStateConflictError("COMMERCE_CATALOG_INITIAL_STATE_INVALID", "Commercial Catalog Item must use the governed initial state.");
  if (message.includes("OFFER_INITIAL_STATE_INVALID")) return new CommercialStateConflictError("COMMERCE_OFFER_INITIAL_STATE_INVALID", "Commercial Offer must use the governed initial state.");
  if (message.includes("CATALOG_INTENT_NOT_APPROVED")) return new CommercialStateConflictError("COMMERCE_CATALOG_INTENT_NOT_APPROVED", "Commercial Catalog Item requires an APPROVED Commerce Intent.");
  if (message.includes("CATALOG_ADAPTER_NOT_COMPLETED")) return new CommercialStateConflictError("COMMERCE_CATALOG_ADAPTER_NOT_COMPLETED", "Optional Commerce Adapter Request must be COMPLETED.");
  if (message.includes("OFFER_CATALOG_NOT_ACTIVE")) return new CommercialStateConflictError("COMMERCE_OFFER_CATALOG_NOT_ACTIVE", "Commercial Offer requires an ACTIVE Catalog Item.");
  if (message.includes("OFFER_CATALOG_STALE")) return new CommercialStateConflictError("COMMERCE_OFFER_CATALOG_STALE", "Commercial Offer Catalog snapshot is stale.");
  if (message.includes("CATALOG_HAS_OPEN_OFFERS")) return new CommercialStateConflictError("COMMERCE_CATALOG_HAS_OPEN_OFFERS", "Commercial Catalog Item cannot be retired while an open Offer exists.");
  if (message.includes("OFFER_HAS_OPEN_PRICING_OR_CAPACITY")) return new CommercialStateConflictError("COMMERCE_OFFER_HAS_OPEN_PRICING_OR_CAPACITY", "Commercial Offer cannot be archived while open Price Definitions or Capacity Plans exist.");
  if (message.includes("SOURCE_HASH_INVALID") || message.includes("CATALOG_HASH_INVALID") || message.includes("CONTENT_HASH_INVALID") || message.includes("REVISION_HASH_INVALID")) return new CommercialStateConflictError("COMMERCE_HASH_INTEGRITY_CONFLICT", "Commercial governance hash integrity validation failed.");
  if (message.includes("INTENT_INVALID") || message.includes("ADAPTER_INVALID") || message.includes("CATALOG_INVALID") || message.includes("SNAPSHOT_INVALID")) return new CommercialInvalidReferenceError("A Commercial Catalog reference is invalid for the active organization.");
  if (message.includes("STATE_CONFLICT") || message.includes("IMMUTABLE") || message.includes("DELETE_FORBIDDEN")) return new CommercialStateConflictError("COMMERCE_RESOURCE_STATE_CONFLICT", "The governed Commercial resource cannot be changed in its current state.");
  if (isUnique(error)) return new CommercialStateConflictError("COMMERCE_RESOURCE_CONFLICT", "A Commercial uniqueness constraint conflicted.");
  return error;
}
