import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceAdapterRequest,
  type CommerceIntent,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const OPERATION_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;
const EVENT_SOURCE = "/omnicommerce/commerce-boundary";

export type CommerceIntentStatus = "PROPOSED" | "PENDING_REVIEW" | "APPROVED" | "REJECTED" | "ARCHIVED";
export type CommerceAdapterRequestStatus = "DRAFT" | "READY" | "SUBMITTED" | "ACCEPTED" | "REJECTED" | "COMPLETED";
export type CommerceIntentType = "PRODUCT_DISCOVERY" | "SERVICE_OFFER" | "CUSTOMER_ENGAGEMENT" | "INTERNAL_PROCESS" | "OTHER";
export type CommerceAdapterType = "ERP" | "CRM" | "ECOMMERCE" | "MES" | "OTHER";

export interface CreateCommerceIntentInput {
  sourceLearningId: string;
  expectedVersion: number;
  ownerMemberId: string;
  title: string;
  description: string;
  intentType: CommerceIntentType;
}
export interface CreateCommerceAdapterRequestInput {
  commerceIntentId: string;
  expectedVersion: number;
  adapterType: CommerceAdapterType;
  operationType: string;
  requestSchema: unknown;
}
export interface VersionedCommerceInput { id: string; expectedVersion: number }
export interface ReasonedCommerceInput extends VersionedCommerceInput { reason: string }
export interface CommerceCommandOptions { causationId?: string | null }
export interface CommerceCursorPageInput { limit?: number; cursor?: string }
export interface CommerceCursorPage<T> { items: T[]; nextCursor: string | null }
export type CommerceCommandResult = {
  id: string;
  resourceType: "COMMERCE_INTENT" | "COMMERCE_ADAPTER_REQUEST";
  status: string;
  aggregateVersion: number;
  correlationId: string;
  snapshotHash?: string;
  commerceIntentId?: string;
};

export class CommerceValidationError extends Error {
  constructor(message: string, readonly code = "VALIDATION_FAILED") { super(message); this.name = "CommerceValidationError"; }
}
export class CommerceInvalidReferenceError extends Error {
  constructor(message: string) { super(message); this.name = "CommerceInvalidReferenceError"; }
}
export class CommerceNotFoundError extends Error {
  constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "CommerceNotFoundError"; }
}
export class CommerceStateConflictError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "CommerceStateConflictError"; }
}

function assertUuid(value: string, field: string): void { if (!UUID_PATTERN.test(value)) throw new CommerceValidationError(`${field} must be a UUID.`); }
function assertVersion(value: number): void { if (!Number.isSafeInteger(value) || value < 1) throw new CommerceValidationError("expectedVersion must be a positive safe integer."); }
function assertIdempotencyKey(value: string): void { if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new CommerceValidationError("Idempotency-Key must contain 1-128 safe characters."); }
function text(value: string, field: string, min: number, max: number): string { const normalized = value.normalize("NFKC").trim(); if (normalized.length < min || normalized.length > max) throw new CommerceValidationError(`${field} must contain ${min}-${max} characters.`); return normalized; }
function operation(value: string): string { const normalized = value.normalize("NFKC").trim().toLowerCase(); if (!OPERATION_PATTERN.test(normalized)) throw new CommerceValidationError("operationType must use 1-100 lowercase machine-key characters."); return normalized; }
function objectJson(value: unknown, field: string): Prisma.InputJsonObject {
  function walk(item: unknown, depth: number): unknown {
    if (depth > 20) throw new CommerceValidationError(`${field} exceeds the maximum nesting depth.`);
    if (item === null || typeof item === "string" || typeof item === "boolean") return item;
    if (typeof item === "number" && Number.isFinite(item)) return item;
    if (Array.isArray(item)) return item.map((entry) => walk(entry, depth + 1));
    if (typeof item === "object") return Object.fromEntries(Object.entries(item as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)).map(([key, entry]) => { if (entry === undefined) throw new CommerceValidationError(`${field} cannot contain undefined.`); return [key, walk(entry, depth + 1)]; }));
    throw new CommerceValidationError(`${field} must be valid JSON.`);
  }
  const normalized = walk(value, 0);
  if (normalized === null || Array.isArray(normalized) || typeof normalized !== "object") throw new CommerceValidationError(`${field} must be a JSON object.`);
  return normalized as Prisma.InputJsonObject;
}
function commandOptions(value: CommerceCommandOptions): { causationId?: string | null } { return value.causationId === undefined ? {} : { causationId: value.causationId }; }
function isUnique(error: unknown): boolean { return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002"; }

async function activeMember(transaction: Prisma.TransactionClient, organizationId: string, memberId: string): Promise<void> {
  const member = await transaction.organizationMember.findFirst({ where: { id: memberId, organizationId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new CommerceInvalidReferenceError("An ACTIVE Organization Member was not found.");
}
async function actorMember(transaction: Prisma.TransactionClient, tenant: TenantContext): Promise<string> {
  if (tenant.actorId === null) throw new CommerceValidationError("A human organization member is required for this command.");
  const member = await transaction.organizationMember.findFirst({ where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" }, select: { id: true } });
  if (member === null) throw new CommerceInvalidReferenceError("The actor is not an ACTIVE member of the organization.");
  return member.id;
}
async function lockIntent(transaction: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceIntent | null> {
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_intent WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? transaction.commerceIntent.findFirst({ where: { id, organizationId } }) : null;
}
async function lockAdapter(transaction: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceAdapterRequest | null> {
  const rows = await transaction.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_adapter_request WHERE organization_id = ${organizationId}::uuid AND id = ${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? transaction.commerceAdapterRequest.findFirst({ where: { id, organizationId } }) : null;
}

export async function createCommerceIntent(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateCommerceIntentInput, options: CommerceCommandOptions = {}): Promise<CommerceCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.sourceLearningId, "sourceLearningId"); assertUuid(input.ownerMemberId, "ownerMemberId"); assertVersion(input.expectedVersion);
  const types = new Set<CommerceIntentType>(["PRODUCT_DISCOVERY", "SERVICE_OFFER", "CUSTOMER_ENGAGEMENT", "INTERNAL_PROCESS", "OTHER"]); if (!types.has(input.intentType)) throw new CommerceValidationError("intentType is invalid.");
  const request = { sourceLearningId: input.sourceLearningId, expectedVersion: input.expectedVersion, ownerMemberId: input.ownerMemberId, title: text(input.title, "title", 1, 200), description: text(input.description, "description", 1, 5000), intentType: input.intentType };
  const id = randomUUID(); let sourceExperimentId = ""; let snapshotHash = "";
  const response: CommerceCommandResult = { id, resourceType: "COMMERCE_INTENT", status: "PROPOSED", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "commerce.intent.create", idempotencyKey, request, responseStatus: 201, ...commandOptions(options),
    audit: () => ({ action: "COMMERCE_INTENT_CREATED", resourceType: "COMMERCE_INTENT", resourceId: id, summary: { status: "PROPOSED", aggregateVersion: 1 } }),
    revision: () => ({ entityType: "COMMERCE_INTENT", entityId: id, entityVersion: 1, payloadHash: canonicalJsonHash({ id, sourceExperimentId, snapshotHash, ...request, status: "PROPOSED", aggregateVersion: 1 }), changeSummary: { operation: "CREATE", status: "PROPOSED" } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.intent.created.v1", subject: `commerce-intent/${id}`, aggregateType: "COMMERCE_INTENT", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, status: "PROPOSED", aggregateVersion: 1, snapshotHash } }),
    execute: async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM experiment_learning WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${input.sourceLearningId}::uuid FOR SHARE`;
      const learning = await transaction.experimentLearning.findFirst({ where: { id: input.sourceLearningId, organizationId: tenant.organizationId } });
      if (learning === null) throw new CommerceInvalidReferenceError("Experiment Learning was not found.");
      if (learning.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (learning.status !== "ACCEPTED") throw new CommerceStateConflictError("COMMERCE_LEARNING_NOT_ACCEPTED", "Commerce Intent requires an ACCEPTED Experiment Learning.");
      await transaction.$queryRaw`SELECT id FROM experiment_experiment WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${learning.experimentId}::uuid FOR SHARE`;
      const experiment = await transaction.experiment.findFirst({ where: { id: learning.experimentId, organizationId: tenant.organizationId } });
      if (experiment === null) throw new CommerceInvalidReferenceError("Source Experiment was not found.");
      await activeMember(transaction, tenant.organizationId, input.ownerMemberId);
      const learningRevision = await transaction.entityRevision.findUnique({ where: { organizationId_entityType_entityId_entityVersion: { organizationId: tenant.organizationId, entityType: "EXPERIMENT_LEARNING", entityId: learning.id, entityVersion: learning.rowVersion } }, select: { payloadHash: true } });
      if (learningRevision === null) throw new CommerceInvalidReferenceError("Accepted Learning revision history was not found.");
      sourceExperimentId = learning.experimentId;
      snapshotHash = canonicalJsonHash({ sourceLearningId: learning.id, learningVersion: learning.rowVersion, learningSnapshotHash: learningRevision.payloadHash, sourceExperimentId, experimentVersion: experiment.rowVersion, experimentSnapshotHash: learning.experimentSnapshotHash });
      response.snapshotHash = snapshotHash;
      await transaction.commerceIntent.create({ data: { id, organizationId: tenant.organizationId, sourceLearningId: learning.id, sourceExperimentId, title: request.title, description: request.description, intentType: request.intentType, ownerMemberId: input.ownerMemberId, snapshotHash } });
      return response;
    }
  });
}

type IntentTransition = "SUBMIT" | "APPROVE" | "REJECT" | "ARCHIVE";
async function transitionIntent(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: IntentTransition, input: VersionedCommerceInput | ReasonedCommerceInput, options: CommerceCommandOptions = {}): Promise<CommerceCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "commerceIntentId"); assertVersion(input.expectedVersion);
  const reason = kind === "APPROVE" || kind === "REJECT" ? text((input as ReasonedCommerceInput).reason, "reason", 1, 2000) : null;
  const target: CommerceIntentStatus = kind === "SUBMIT" ? "PENDING_REVIEW" : kind === "APPROVE" ? "APPROVED" : kind === "REJECT" ? "REJECTED" : "ARCHIVED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let snapshotHash = ""; let revisionHash = "";
  const response: CommerceCommandResult = { id: input.id, resourceType: "COMMERCE_INTENT", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `commerce.intent.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...commandOptions(options),
    audit: () => ({ action: "COMMERCE_INTENT_STATUS_CHANGED", resourceType: "COMMERCE_INTENT", resourceId: input.id, summary: { previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "COMMERCE_INTENT", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.intent.status.changed.v1", subject: `commerce-intent/${input.id}`, aggregateType: "COMMERCE_INTENT", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, status: target, aggregateVersion: response.aggregateVersion, snapshotHash } }),
    execute: async (transaction) => {
      const current = await lockIntent(transaction, tenant.organizationId, input.id); if (current === null) throw new CommerceNotFoundError("Commerce Intent");
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      previousStatus = current.status; snapshotHash = current.snapshotHash; response.snapshotHash = snapshotHash;
      const valid = (kind === "SUBMIT" && current.status === "PROPOSED") || ((kind === "APPROVE" || kind === "REJECT") && current.status === "PENDING_REVIEW") || (kind === "ARCHIVE" && current.status === "APPROVED");
      if (!valid) throw new CommerceStateConflictError("COMMERCE_INTENT_STATE_CONFLICT", `Commerce Intent cannot transition from ${current.status} to ${target}.`);
      const reviewer = kind === "APPROVE" || kind === "REJECT" ? await actorMember(transaction, tenant) : null;
      const updated = await transaction.commerceIntent.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: current.status, rowVersion: input.expectedVersion }, data: { status: target, rowVersion: { increment: 1 }, ...(reviewer === null ? {} : { approvedByMemberId: reviewer, approvalReason: reason }) } });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = canonicalJsonHash({ id: current.id, sourceLearningId: current.sourceLearningId, sourceExperimentId: current.sourceExperimentId, title: current.title, description: current.description, intentType: current.intentType, ownerMemberId: current.ownerMemberId, snapshotHash, previousStatus, status: target, aggregateVersion: response.aggregateVersion, reviewer, reason });
      return response;
    }
  });
}
export const submitCommerceIntent = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionIntent(p, t, k, "SUBMIT", i, o);
export const approveCommerceIntent = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionIntent(p, t, k, "APPROVE", i, o);
export const rejectCommerceIntent = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionIntent(p, t, k, "REJECT", i, o);
export const archiveCommerceIntent = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionIntent(p, t, k, "ARCHIVE", i, o);

export async function createCommerceAdapterRequest(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateCommerceAdapterRequestInput, options: CommerceCommandOptions = {}): Promise<CommerceCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.commerceIntentId, "commerceIntentId"); assertVersion(input.expectedVersion);
  const types = new Set<CommerceAdapterType>(["ERP", "CRM", "ECOMMERCE", "MES", "OTHER"]); if (!types.has(input.adapterType)) throw new CommerceValidationError("adapterType is invalid.");
  const request = { commerceIntentId: input.commerceIntentId, expectedVersion: input.expectedVersion, adapterType: input.adapterType, operationType: operation(input.operationType), requestSchema: objectJson(input.requestSchema, "requestSchema") };
  const id = randomUUID(); let revisionHash = "";
  const response: CommerceCommandResult = { id, commerceIntentId: input.commerceIntentId, resourceType: "COMMERCE_ADAPTER_REQUEST", status: "DRAFT", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "commerce.adapter.request.create", idempotencyKey, request, responseStatus: 201, ...commandOptions(options),
    audit: { action: "COMMERCE_ADAPTER_REQUEST_CREATED", resourceType: "COMMERCE_ADAPTER_REQUEST", resourceId: id, summary: { commerceIntentId: input.commerceIntentId, status: "DRAFT", aggregateVersion: 1 } },
    revision: () => ({ entityType: "COMMERCE_ADAPTER_REQUEST", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", status: "DRAFT" } }),
    event: { source: EVENT_SOURCE, type: "commerce.adapter.request.created.v1", subject: `commerce-adapter-request/${id}`, aggregateType: "COMMERCE_ADAPTER_REQUEST", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { id, status: "DRAFT", aggregateVersion: 1 } },
    execute: async (transaction) => {
      const intent = await lockIntent(transaction, tenant.organizationId, input.commerceIntentId); if (intent === null) throw new CommerceInvalidReferenceError("Commerce Intent was not found.");
      if (intent.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (intent.status !== "APPROVED") throw new CommerceStateConflictError("COMMERCE_INTENT_NOT_APPROVED", "Adapter Requests require an APPROVED Commerce Intent.");
      const requestedByMemberId = await actorMember(transaction, tenant);
      revisionHash = canonicalJsonHash({ id, ...request, requestedByMemberId, status: "DRAFT", aggregateVersion: 1 });
      await transaction.commerceAdapterRequest.create({ data: { id, organizationId: tenant.organizationId, commerceIntentId: input.commerceIntentId, adapterType: input.adapterType, operationType: request.operationType, requestSchema: request.requestSchema, requestedByMemberId } });
      return response;
    }
  });
}

type AdapterTransition = "READY" | "SUBMIT" | "ACCEPT" | "REJECT" | "COMPLETE";
async function transitionAdapter(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: AdapterTransition, input: VersionedCommerceInput | ReasonedCommerceInput, options: CommerceCommandOptions = {}): Promise<CommerceCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertUuid(input.id, "commerceAdapterRequestId"); assertVersion(input.expectedVersion);
  const reason = kind === "ACCEPT" || kind === "REJECT" ? text((input as ReasonedCommerceInput).reason, "reason", 1, 2000) : null;
  const target: CommerceAdapterRequestStatus = kind === "READY" ? "READY" : kind === "SUBMIT" ? "SUBMITTED" : kind === "ACCEPT" ? "ACCEPTED" : kind === "REJECT" ? "REJECTED" : "COMPLETED";
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) };
  let previousStatus = ""; let commerceIntentId = ""; let revisionHash = "";
  const response: CommerceCommandResult = { id: input.id, resourceType: "COMMERCE_ADAPTER_REQUEST", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: `commerce.adapter.request.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...commandOptions(options),
    audit: () => ({ action: "COMMERCE_ADAPTER_REQUEST_STATUS_CHANGED", resourceType: "COMMERCE_ADAPTER_REQUEST", resourceId: input.id, summary: { commerceIntentId, previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "COMMERCE_ADAPTER_REQUEST", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "commerce.adapter.request.status.changed.v1", subject: `commerce-adapter-request/${input.id}`, aggregateType: "COMMERCE_ADAPTER_REQUEST", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { id: input.id, status: target, aggregateVersion: response.aggregateVersion } }),
    execute: async (transaction) => {
      const current = await lockAdapter(transaction, tenant.organizationId, input.id); if (current === null) throw new CommerceNotFoundError("Commerce Adapter Request");
      if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      previousStatus = current.status; commerceIntentId = current.commerceIntentId; response.commerceIntentId = commerceIntentId;
      const valid = (kind === "READY" && current.status === "DRAFT") || (kind === "SUBMIT" && current.status === "READY") || ((kind === "ACCEPT" || kind === "REJECT") && current.status === "SUBMITTED") || (kind === "COMPLETE" && current.status === "ACCEPTED");
      if (!valid) throw new CommerceStateConflictError("COMMERCE_ADAPTER_STATE_CONFLICT", `Commerce Adapter Request cannot transition from ${current.status} to ${target}.`);
      const reviewer = kind === "ACCEPT" || kind === "REJECT" ? await actorMember(transaction, tenant) : null;
      const updated = await transaction.commerceAdapterRequest.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, status: current.status, rowVersion: input.expectedVersion }, data: { status: target, rowVersion: { increment: 1 }, ...(reviewer === null ? {} : { reviewedByMemberId: reviewer, reviewReason: reason }) } });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = canonicalJsonHash({ id: current.id, commerceIntentId, adapterType: current.adapterType, operationType: current.operationType, requestSchema: current.requestSchema, requestedByMemberId: current.requestedByMemberId, previousStatus, status: target, aggregateVersion: response.aggregateVersion, reviewer, reason });
      return response;
    }
  });
}
export const markCommerceAdapterRequestReady = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionAdapter(p, t, k, "READY", i, o);
export const submitCommerceAdapterRequest = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionAdapter(p, t, k, "SUBMIT", i, o);
export const acceptCommerceAdapterRequest = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionAdapter(p, t, k, "ACCEPT", i, o);
export const rejectCommerceAdapterRequest = (p: PrismaClient, t: TenantContext, k: string, i: ReasonedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionAdapter(p, t, k, "REJECT", i, o);
export const completeCommerceAdapterRequest = (p: PrismaClient, t: TenantContext, k: string, i: VersionedCommerceInput, o: CommerceCommandOptions = {}): Promise<CommerceCommandResult> => transitionAdapter(p, t, k, "COMPLETE", i, o);

type Cursor = { createdAt: string; id: string };
function pageLimit(value?: number): number { const result = value ?? 50; if (!Number.isInteger(result) || result < 1 || result > 100) throw new CommerceValidationError("limit must be an integer from 1 to 100."); return result; }
function encodeCursor(value: { createdAt: Date; id: string }): string { return Buffer.from(JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id }), "utf8").toString("base64url"); }
function decodeCursor(value?: string): Cursor | null { if (value === undefined) return null; try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor; if (!UUID_PATTERN.test(parsed.id) || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error(); return parsed; } catch { throw new CommerceValidationError("cursor is invalid."); } }
function cursorWhere(cursor: Cursor | null): { OR?: Array<{ createdAt: { gt: Date } } | { createdAt: Date; id: { gt: string } }> } { return cursor === null ? {} : { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] }; }
function pageRows<T extends { createdAt: Date; id: string }>(rows: T[], limit: number): CommerceCursorPage<T> { const hasNext = rows.length > limit; const items = hasNext ? rows.slice(0, limit) : rows; const last = items.at(-1); return { items, nextCursor: hasNext && last ? encodeCursor(last) : null }; }

export async function listCommerceIntents(prisma: PrismaClient, tenant: TenantContext, page: CommerceCursorPageInput = {}): Promise<CommerceCursorPage<CommerceIntent>> { const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => pageRows(await tx.commerceIntent.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit)); }
export async function getCommerceIntent(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceIntent> { assertUuid(id, "commerceIntentId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceIntent.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (row === null) throw new CommerceNotFoundError("Commerce Intent"); return row; }); }
export async function listCommerceAdapterRequests(prisma: PrismaClient, tenant: TenantContext, page: CommerceCursorPageInput = {}): Promise<CommerceCursorPage<CommerceAdapterRequest>> { const limit = pageLimit(page.limit); const cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => pageRows(await tx.commerceAdapterRequest.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit)); }
export async function getCommerceAdapterRequest(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceAdapterRequest> { assertUuid(id, "commerceAdapterRequestId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceAdapterRequest.findFirst({ where: { id, organizationId: tenant.organizationId } }); if (row === null) throw new CommerceNotFoundError("Commerce Adapter Request"); return row; }); }

export function mapCommerceDatabaseError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError();
  if (message.includes("INTENT_INITIAL_STATE_INVALID")) return new CommerceStateConflictError("COMMERCE_INTENT_INITIAL_STATE_INVALID", "Commerce Intent must be created in the governed initial state.");
  if (message.includes("ADAPTER_INITIAL_STATE_INVALID")) return new CommerceStateConflictError("COMMERCE_ADAPTER_INITIAL_STATE_INVALID", "Commerce Adapter Request must be created in the governed initial state.");
  if (message.includes("SOURCE_INVALID") || message.includes("INTENT_INVALID")) return new CommerceInvalidReferenceError("A Commerce boundary reference is invalid for the active organization.");
  if (message.includes("LEARNING_NOT_ACCEPTED")) return new CommerceStateConflictError("COMMERCE_LEARNING_NOT_ACCEPTED", "Commerce Intent requires an ACCEPTED Experiment Learning.");
  if (message.includes("INTENT_NOT_APPROVED")) return new CommerceStateConflictError("COMMERCE_INTENT_NOT_APPROVED", "Adapter Requests require an APPROVED Commerce Intent.");
  if (message.includes("STATE_CONFLICT") || message.includes("IMMUTABLE") || message.includes("DELETE_FORBIDDEN")) return new CommerceStateConflictError("COMMERCE_RESOURCE_STATE_CONFLICT", "The governed Commerce boundary resource cannot be changed in its current state.");
  if (isUnique(error)) return new CommerceStateConflictError("COMMERCE_RESOURCE_CONFLICT", "A Commerce boundary uniqueness constraint conflicted.");
  return error;
}
