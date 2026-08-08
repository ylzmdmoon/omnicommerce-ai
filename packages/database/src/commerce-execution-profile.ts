import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceExecutionProfile,
  type CommerceExecutionProfileStatus,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import { canonicalJsonHash, OptimisticConcurrencyError } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MACHINE_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;
const HOST_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*$/u;
const IPV4_NUMERIC_FORM_PATTERN = /^(?:0x[0-9a-f]+|[0-9]+)(?:\.(?:0x[0-9a-f]+|[0-9]+)){0,3}$/iu;
const FORBIDDEN_HOST_SUFFIX_PATTERN = /(^|\.)(?:localhost|local|lan|home|internal)$/u;
const JWT_PATTERN = /^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/u;
const ENCODED_UNSAFE_PATH_OCTET_PATTERN = /%(?:25)*(?:2e|2f|5c|0[0-9a-f]|1[0-9a-f]|7f)/iu;
const EVENT_SOURCE = "/omnicommerce/commerce-execution-profile";

export type ExecutionProfileStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "ACTIVE" | "REJECTED" | "DISABLED";
export type ExecutionProfileAuthMode = "NONE" | "BEARER_TOKEN";
export interface CreateCommerceExecutionProfileInput {
  targetKey: string;
  operationKey: string;
  host: string;
  path: string;
  authMode: ExecutionProfileAuthMode;
  credentialRef?: string | null;
  requestBuilderKey: string;
  responseParserKey: string;
  requestTimeoutMs?: number;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  ownerMemberId: string;
}
export interface UpdateCommerceExecutionProfileInput {
  id: string;
  expectedVersion: number;
  targetKey?: string;
  operationKey?: string;
  host?: string;
  path?: string;
  authMode?: ExecutionProfileAuthMode;
  credentialRef?: string | null;
  requestBuilderKey?: string;
  responseParserKey?: string;
  requestTimeoutMs?: number;
  maxRequestBytes?: number;
  maxResponseBytes?: number;
  ownerMemberId?: string;
}
export interface VersionedExecutionProfileInput { id: string; expectedVersion: number }
export interface ReviewedExecutionProfileInput extends VersionedExecutionProfileInput { reason: string }
export interface ExecutionProfileCommandOptions { causationId?: string | null }
export interface ExecutionProfilePageInput { limit?: number; cursor?: string }
export interface ExecutionProfilePage<T> { items: T[]; nextCursor: string | null }
export interface ExecutionProfileCommandResult extends Prisma.InputJsonObject {
  id: string;
  resourceType: "COMMERCE_EXECUTION_PROFILE";
  status: ExecutionProfileStatus;
  aggregateVersion: number;
  contentHash: string;
  correlationId: string;
}

export class ExecutionProfileValidationError extends Error { constructor(message: string, readonly code = "VALIDATION_FAILED") { super(message); this.name = "ExecutionProfileValidationError"; } }
export class ExecutionProfileInvalidReferenceError extends Error { constructor(message: string) { super(message); this.name = "ExecutionProfileInvalidReferenceError"; } }
export class ExecutionProfileNotFoundError extends Error { constructor() { super("Commerce Execution Profile was not found in the active organization."); this.name = "ExecutionProfileNotFoundError"; } }
export class ExecutionProfileStateConflictError extends Error { constructor(readonly code: string, message: string) { super(message); this.name = "ExecutionProfileStateConflictError"; } }

function assertUuid(value: string, field: string): void { if (!UUID_PATTERN.test(value)) throw new ExecutionProfileValidationError(`${field} must be a UUID.`); }
function assertVersion(value: number): void { if (!Number.isSafeInteger(value) || value < 1) throw new ExecutionProfileValidationError("expectedVersion must be a positive safe integer."); }
function assertIdempotencyKey(value: string): void { if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new ExecutionProfileValidationError("Idempotency-Key must contain 1-128 safe characters."); }
function assertAllowedKeys(value: object, allowed: readonly string[]): void {
  const unexpected = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unexpected.length > 0) throw new ExecutionProfileValidationError(`Unexpected Execution Profile fields: ${unexpected.sort().join(", ")}.`);
}
function machineKey(value: string, field: string): string { const normalized = value.normalize("NFKC").trim().toLowerCase(); if (!MACHINE_KEY_PATTERN.test(normalized)) throw new ExecutionProfileValidationError(`${field} must use 1-100 lowercase machine-key characters.`); return normalized; }
function isCanonicalDnsHostname(value: string): boolean { try { return new URL(`https://${value}/`).hostname === value; } catch { return false; } }
function hostName(value: string): string {
  const normalized = value.normalize("NFKC").trim().toLowerCase().replace(/\.+$/u, "");
  if (normalized.length < 1 || normalized.length > 253 || !HOST_PATTERN.test(normalized) || IPV4_NUMERIC_FORM_PATTERN.test(normalized) || !isCanonicalDnsHostname(normalized) || FORBIDDEN_HOST_SUFFIX_PATTERN.test(normalized)) throw new ExecutionProfileValidationError("host must be a canonical ASCII DNS hostname outside IP literal, local and private naming forms.");
  return normalized;
}
function httpsPath(value: string): string {
  const normalized = value.normalize("NFKC").trim();
  const containsControl = [...normalized].some((character) => character.codePointAt(0)! <= 31 || character.codePointAt(0) === 127);
  if (normalized.length < 1 || normalized.length > 500 || !normalized.startsWith("/") || normalized.includes("//") || normalized.includes("?") || normalized.includes("#") || normalized.includes("\\") || containsControl || /(?:^|\/)(?:\.|%2e)(?:\.|%2e)?(?:\/|$)/iu.test(normalized) || ENCODED_UNSAFE_PATH_OCTET_PATTERN.test(normalized)) throw new ExecutionProfileValidationError("path must be an absolute query-free HTTPS path without traversal, encoded separators or encoded controls.");
  return normalized;
}
function credentialAlias(value: string): string { const normalized = machineKey(value, "credentialRef"); if (JWT_PATTERN.test(normalized)) throw new ExecutionProfileValidationError("credentialRef must be an opaque alias, not a credential value."); return normalized; }
function authConfiguration(authMode: ExecutionProfileAuthMode, credentialRef: string | null | undefined): { authMode: ExecutionProfileAuthMode; credentialRef: string | null } {
  if (authMode !== "NONE" && authMode !== "BEARER_TOKEN") throw new ExecutionProfileValidationError("authMode must be NONE or BEARER_TOKEN.");
  if (authMode === "NONE") { if (credentialRef !== null && credentialRef !== undefined) throw new ExecutionProfileValidationError("credentialRef must be null when authMode is NONE."); return { authMode, credentialRef: null }; }
  if (credentialRef === null || credentialRef === undefined) throw new ExecutionProfileValidationError("credentialRef is required when authMode is BEARER_TOKEN.");
  return { authMode, credentialRef: credentialAlias(credentialRef) };
}
function boundedInteger(value: number, field: string, minimum: number, maximum: number): number { if (!Number.isSafeInteger(value) || value < minimum || value > maximum) throw new ExecutionProfileValidationError(`${field} must be an integer from ${minimum} to ${maximum}.`); return value; }
function reason(value: string, field: string): string { const normalized = value.normalize("NFKC").trim(); if (normalized.length < 1 || normalized.length > 2000) throw new ExecutionProfileValidationError(`${field} must contain 1-2000 characters.`); return normalized; }
function commandOptions(value: ExecutionProfileCommandOptions): { causationId?: string | null } { return value.causationId === undefined ? {} : { causationId: value.causationId }; }
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }

function profileContent(value: Pick<CommerceExecutionProfile, "targetKey" | "operationKey" | "host" | "port" | "path" | "authMode" | "credentialRef" | "requestBuilderKey" | "responseParserKey" | "requestTimeoutMs" | "maxRequestBytes" | "maxResponseBytes" | "ownerMemberId" | "status" | "reviewedByMemberId" | "reviewReason" | "activatedAt" | "rejectedAt" | "disabledAt" | "disableReason">): object {
  return { targetKey: value.targetKey, operationKey: value.operationKey, host: value.host, port: value.port, path: value.path, authMode: value.authMode, credentialRef: value.credentialRef, requestBuilderKey: value.requestBuilderKey, responseParserKey: value.responseParserKey, requestTimeoutMs: value.requestTimeoutMs, maxRequestBytes: value.maxRequestBytes, maxResponseBytes: value.maxResponseBytes, ownerMemberId: value.ownerMemberId, status: value.status, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, activatedAt: iso(value.activatedAt), rejectedAt: iso(value.rejectedAt), disabledAt: iso(value.disabledAt), disableReason: value.disableReason };
}
function profilePayloadHash(value: CommerceExecutionProfile): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, contentHash: value.contentHash, ...profileContent(value) }); }
function profileEvent(value: CommerceExecutionProfile, type: string): { source: string; type: string; subject: string; aggregateType: string; aggregateId: string; aggregateVersion: number; classification: string; payload: Prisma.InputJsonObject } { return { source: EVENT_SOURCE, type, subject: `commerce-execution-profile/${value.id}`, aggregateType: "COMMERCE_EXECUTION_PROFILE", aggregateId: value.id, aggregateVersion: value.rowVersion, classification: "RESTRICTED", payload: { id: value.id, targetKey: value.targetKey, operationKey: value.operationKey, authMode: value.authMode, status: value.status, aggregateVersion: value.rowVersion, contentHash: value.contentHash } }; }

function normalizedCreate(input: CreateCommerceExecutionProfileInput): Omit<CreateCommerceExecutionProfileInput, "credentialRef" | "requestTimeoutMs" | "maxRequestBytes" | "maxResponseBytes"> & { credentialRef: string | null; requestTimeoutMs: number; maxRequestBytes: number; maxResponseBytes: number } {
  assertUuid(input.ownerMemberId, "ownerMemberId");
  const auth = authConfiguration(input.authMode, input.credentialRef);
  return { targetKey: machineKey(input.targetKey, "targetKey"), operationKey: machineKey(input.operationKey, "operationKey"), host: hostName(input.host), path: httpsPath(input.path), ...auth, requestBuilderKey: machineKey(input.requestBuilderKey, "requestBuilderKey"), responseParserKey: machineKey(input.responseParserKey, "responseParserKey"), requestTimeoutMs: boundedInteger(input.requestTimeoutMs ?? 10000, "requestTimeoutMs", 1000, 30000), maxRequestBytes: boundedInteger(input.maxRequestBytes ?? 262144, "maxRequestBytes", 1024, 1048576), maxResponseBytes: boundedInteger(input.maxResponseBytes ?? 1048576, "maxResponseBytes", 1024, 8388608), ownerMemberId: input.ownerMemberId };
}
function validateStored(value: CommerceExecutionProfile): void {
  if (machineKey(value.targetKey, "targetKey") !== value.targetKey || machineKey(value.operationKey, "operationKey") !== value.operationKey || hostName(value.host) !== value.host || httpsPath(value.path) !== value.path || value.port !== 443 || machineKey(value.requestBuilderKey, "requestBuilderKey") !== value.requestBuilderKey || machineKey(value.responseParserKey, "responseParserKey") !== value.responseParserKey) throw new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_NOT_READY", "Execution Profile configuration is not canonical.");
  authConfiguration(value.authMode, value.credentialRef);
  boundedInteger(value.requestTimeoutMs, "requestTimeoutMs", 1000, 30000); boundedInteger(value.maxRequestBytes, "maxRequestBytes", 1024, 1048576); boundedInteger(value.maxResponseBytes, "maxResponseBytes", 1024, 8388608);
  if (canonicalJsonHash(profileContent(value)) !== value.contentHash) throw new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_HASH_INVALID", "Execution Profile content hash is invalid.");
}
async function assertActiveMember(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<void> { const member = await tx.organizationMember.findFirst({ where: { organizationId, id, status: "ACTIVE" }, select: { id: true } }); if (member === null) throw new ExecutionProfileInvalidReferenceError("An ACTIVE owner member was not found."); }
async function activeActorMember(tx: Prisma.TransactionClient, tenant: TenantContext): Promise<string> { if (tenant.actorId === null) throw new ExecutionProfileValidationError("A human organization member is required."); const member = await tx.organizationMember.findFirst({ where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" }, select: { id: true } }); if (member === null) throw new ExecutionProfileInvalidReferenceError("The actor is not an ACTIVE organization member."); return member.id; }
async function lockProfile(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceExecutionProfile | null> { const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_execution_profile WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`; return rows.length === 1 ? tx.commerceExecutionProfile.findFirst({ where: { organizationId, id } }) : null; }

export async function createCommerceExecutionProfile(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateCommerceExecutionProfileInput, options: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertAllowedKeys(input, ["targetKey", "operationKey", "host", "path", "authMode", "credentialRef", "requestBuilderKey", "responseParserKey", "requestTimeoutMs", "maxRequestBytes", "maxResponseBytes", "ownerMemberId"]); const request = normalizedCreate(input); const id = randomUUID(); let created!: CommerceExecutionProfile; let revisionHash = ""; const response: ExecutionProfileCommandResult = { id, resourceType: "COMMERCE_EXECUTION_PROFILE", status: "DRAFT", aggregateVersion: 1, contentHash: "", correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.profile.create", idempotencyKey, request, responseStatus: 201, ...commandOptions(options), audit: () => ({ action: "COMMERCE_EXECUTION_PROFILE_CREATED", resourceType: "COMMERCE_EXECUTION_PROFILE", resourceId: id, summary: { targetKey: created.targetKey, operationKey: created.operationKey, authMode: created.authMode, status: created.status, aggregateVersion: created.rowVersion } }), revision: () => ({ entityType: "COMMERCE_EXECUTION_PROFILE", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", status: "DRAFT" } }), event: () => profileEvent(created, "commerce.execution.profile.created.v1"), execute: async (tx) => {
    await assertActiveMember(tx, tenant.organizationId, request.ownerMemberId); const draft = { id, organizationId: tenant.organizationId, ...request, port: 443, status: "DRAFT" as const, rowVersion: 1, contentHash: "", reviewedByMemberId: null, reviewReason: null, activatedAt: null, rejectedAt: null, disabledAt: null, disableReason: null, createdAt: new Date(), updatedAt: new Date() } as CommerceExecutionProfile; draft.contentHash = canonicalJsonHash(profileContent(draft)); created = await tx.commerceExecutionProfile.create({ data: { id, organizationId: tenant.organizationId, ...request, port: 443, contentHash: draft.contentHash } }); revisionHash = profilePayloadHash(created); response.contentHash = created.contentHash; return response;
  } }).catch((error) => { throw mapExecutionProfileDatabaseError(error); });
}

export async function updateCommerceExecutionProfile(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: UpdateCommerceExecutionProfileInput, options: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertAllowedKeys(input, ["id", "expectedVersion", "targetKey", "operationKey", "host", "path", "authMode", "credentialRef", "requestBuilderKey", "responseParserKey", "requestTimeoutMs", "maxRequestBytes", "maxResponseBytes", "ownerMemberId"]); assertUuid(input.id, "profileId"); assertVersion(input.expectedVersion);
  const patch: Partial<Pick<CommerceExecutionProfile, "targetKey" | "operationKey" | "host" | "path" | "authMode" | "credentialRef" | "requestBuilderKey" | "responseParserKey" | "requestTimeoutMs" | "maxRequestBytes" | "maxResponseBytes" | "ownerMemberId">> = {};
  if (input.targetKey !== undefined) patch.targetKey = machineKey(input.targetKey, "targetKey"); if (input.operationKey !== undefined) patch.operationKey = machineKey(input.operationKey, "operationKey"); if (input.host !== undefined) patch.host = hostName(input.host); if (input.path !== undefined) patch.path = httpsPath(input.path); if (input.requestBuilderKey !== undefined) patch.requestBuilderKey = machineKey(input.requestBuilderKey, "requestBuilderKey"); if (input.responseParserKey !== undefined) patch.responseParserKey = machineKey(input.responseParserKey, "responseParserKey"); if (input.requestTimeoutMs !== undefined) patch.requestTimeoutMs = boundedInteger(input.requestTimeoutMs, "requestTimeoutMs", 1000, 30000); if (input.maxRequestBytes !== undefined) patch.maxRequestBytes = boundedInteger(input.maxRequestBytes, "maxRequestBytes", 1024, 1048576); if (input.maxResponseBytes !== undefined) patch.maxResponseBytes = boundedInteger(input.maxResponseBytes, "maxResponseBytes", 1024, 8388608); if (input.ownerMemberId !== undefined) { assertUuid(input.ownerMemberId, "ownerMemberId"); patch.ownerMemberId = input.ownerMemberId; }
  if (input.authMode !== undefined) { if (input.authMode !== "NONE" && input.authMode !== "BEARER_TOKEN") throw new ExecutionProfileValidationError("authMode must be NONE or BEARER_TOKEN."); patch.authMode = input.authMode; }
  if (input.credentialRef !== undefined) patch.credentialRef = input.credentialRef === null ? null : credentialAlias(input.credentialRef);
  if (Object.keys(patch).length < 1) throw new ExecutionProfileValidationError("At least one mutable Execution Profile field is required.");
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...patch }; let updated!: CommerceExecutionProfile; let revisionHash = ""; const response: ExecutionProfileCommandResult = { id: input.id, resourceType: "COMMERCE_EXECUTION_PROFILE", status: "DRAFT", aggregateVersion: input.expectedVersion + 1, contentHash: "", correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.execution.profile.update", idempotencyKey, request, responseStatus: 200, ...commandOptions(options), audit: () => ({ action: "COMMERCE_EXECUTION_PROFILE_UPDATED", resourceType: "COMMERCE_EXECUTION_PROFILE", resourceId: input.id, summary: { targetKey: updated.targetKey, operationKey: updated.operationKey, authMode: updated.authMode, status: updated.status, aggregateVersion: updated.rowVersion } }), revision: () => ({ entityType: "COMMERCE_EXECUTION_PROFILE", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { operation: "UPDATE", status: "DRAFT" } }), event: () => profileEvent(updated, "commerce.execution.profile.updated.v1"), execute: async (tx) => {
    const current = await lockProfile(tx, tenant.organizationId, input.id); if (current === null) throw new ExecutionProfileNotFoundError(); if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (current.status !== "DRAFT") throw new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_NOT_DRAFT", "Only DRAFT Execution Profiles can be updated.");
    const mergedAuthMode = patch.authMode ?? current.authMode; const mergedCredentialRef = patch.credentialRef === undefined ? current.credentialRef : patch.credentialRef; const auth = authConfiguration(mergedAuthMode, mergedCredentialRef); patch.authMode = auth.authMode; patch.credentialRef = auth.credentialRef; if (patch.ownerMemberId !== undefined) await assertActiveMember(tx, tenant.organizationId, patch.ownerMemberId);
    const next = { ...current, ...patch, rowVersion: current.rowVersion + 1 } as CommerceExecutionProfile; next.contentHash = canonicalJsonHash(profileContent(next)); updated = await tx.commerceExecutionProfile.update({ where: { id: current.id }, data: { ...patch, contentHash: next.contentHash, rowVersion: { increment: 1 } } }); revisionHash = profilePayloadHash(updated); response.contentHash = updated.contentHash; return response;
  } }).catch((error) => { throw mapExecutionProfileDatabaseError(error); });
}

type ProfileTransition = "READY" | "SUBMIT" | "ACTIVATE" | "REJECT" | "DISABLE";
async function transitionExecutionProfile(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: ProfileTransition, input: VersionedExecutionProfileInput | ReviewedExecutionProfileInput, options: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> {
  assertIdempotencyKey(idempotencyKey); assertAllowedKeys(input, ["id", "expectedVersion", ...(["ACTIVATE", "REJECT", "DISABLE"].includes(kind) ? ["reason"] : [])]); assertUuid(input.id, "profileId"); assertVersion(input.expectedVersion); const normalizedReason = ["ACTIVATE", "REJECT", "DISABLE"].includes(kind) ? reason((input as ReviewedExecutionProfileInput).reason, kind === "DISABLE" ? "disableReason" : "reviewReason") : null; const target: ExecutionProfileStatus = kind === "READY" ? "READY" : kind === "SUBMIT" ? "PENDING_REVIEW" : kind === "ACTIVATE" ? "ACTIVE" : kind === "REJECT" ? "REJECTED" : "DISABLED"; const request = { id: input.id, expectedVersion: input.expectedVersion, ...(normalizedReason === null ? {} : { reason: normalizedReason }) };
  let previousStatus: CommerceExecutionProfileStatus = "DRAFT"; let updated!: CommerceExecutionProfile; let revisionHash = ""; const response: ExecutionProfileCommandResult = { id: input.id, resourceType: "COMMERCE_EXECUTION_PROFILE", status: target, aggregateVersion: input.expectedVersion + 1, contentHash: "", correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: `commerce.execution.profile.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...commandOptions(options), audit: () => ({ action: "COMMERCE_EXECUTION_PROFILE_STATUS_CHANGED", resourceType: "COMMERCE_EXECUTION_PROFILE", resourceId: input.id, summary: { targetKey: updated.targetKey, operationKey: updated.operationKey, authMode: updated.authMode, previousStatus, status: updated.status, aggregateVersion: updated.rowVersion } }), revision: () => ({ entityType: "COMMERCE_EXECUTION_PROFILE", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }), event: () => profileEvent(updated, "commerce.execution.profile.status.changed.v1"), execute: async (tx) => {
    const current = await lockProfile(tx, tenant.organizationId, input.id); if (current === null) throw new ExecutionProfileNotFoundError(); if (current.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); previousStatus = current.status;
    const valid = (kind === "READY" && current.status === "DRAFT") || (kind === "SUBMIT" && current.status === "READY") || ((kind === "ACTIVATE" || kind === "REJECT") && current.status === "PENDING_REVIEW") || (kind === "DISABLE" && current.status === "ACTIVE"); if (!valid) throw new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_STATE_CONFLICT", `Execution Profile cannot transition from ${current.status} to ${target}.`);
    if (kind === "READY") { validateStored(current); await assertActiveMember(tx, tenant.organizationId, current.ownerMemberId); }
    const reviewer = kind === "ACTIVATE" || kind === "REJECT" ? await activeActorMember(tx, tenant) : null; const now = new Date(); const next = { ...current, status: target as CommerceExecutionProfileStatus, rowVersion: current.rowVersion + 1, ...(reviewer === null ? {} : { reviewedByMemberId: reviewer, reviewReason: normalizedReason }), ...(kind === "ACTIVATE" ? { activatedAt: now } : {}), ...(kind === "REJECT" ? { rejectedAt: now } : {}), ...(kind === "DISABLE" ? { disabledAt: now, disableReason: normalizedReason } : {}) } as CommerceExecutionProfile; next.contentHash = canonicalJsonHash(profileContent(next)); updated = await tx.commerceExecutionProfile.update({ where: { id: current.id }, data: { status: target, rowVersion: { increment: 1 }, contentHash: next.contentHash, ...(reviewer === null ? {} : { reviewedByMemberId: reviewer, reviewReason: normalizedReason }), ...(kind === "ACTIVATE" ? { activatedAt: now } : {}), ...(kind === "REJECT" ? { rejectedAt: now } : {}), ...(kind === "DISABLE" ? { disabledAt: now, disableReason: normalizedReason } : {}) } }); revisionHash = profilePayloadHash(updated); response.contentHash = updated.contentHash; return response;
  } }).catch((error) => { throw mapExecutionProfileDatabaseError(error); });
}

export const markCommerceExecutionProfileReady = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExecutionProfileInput, o: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> => transitionExecutionProfile(p, t, k, "READY", i, o);
export const submitCommerceExecutionProfile = (p: PrismaClient, t: TenantContext, k: string, i: VersionedExecutionProfileInput, o: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> => transitionExecutionProfile(p, t, k, "SUBMIT", i, o);
export const activateCommerceExecutionProfile = (p: PrismaClient, t: TenantContext, k: string, i: ReviewedExecutionProfileInput, o: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> => transitionExecutionProfile(p, t, k, "ACTIVATE", i, o);
export const rejectCommerceExecutionProfile = (p: PrismaClient, t: TenantContext, k: string, i: ReviewedExecutionProfileInput, o: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> => transitionExecutionProfile(p, t, k, "REJECT", i, o);
export const disableCommerceExecutionProfile = (p: PrismaClient, t: TenantContext, k: string, i: ReviewedExecutionProfileInput, o: ExecutionProfileCommandOptions = {}): Promise<ExecutionProfileCommandResult> => transitionExecutionProfile(p, t, k, "DISABLE", i, o);

type Cursor = { createdAt: string; id: string };
function pageLimit(value?: number): number { const result = value ?? 50; if (!Number.isInteger(result) || result < 1 || result > 100) throw new ExecutionProfileValidationError("limit must be an integer from 1 to 100."); return result; }
function encodeCursor(value: { createdAt: Date; id: string }): string { return Buffer.from(JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id }), "utf8").toString("base64url"); }
function decodeCursor(value?: string): Cursor | null { if (value === undefined) return null; try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor; if (!UUID_PATTERN.test(parsed.id) || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error(); return parsed; } catch { throw new ExecutionProfileValidationError("cursor is invalid."); } }
function cursorWhere(cursor: Cursor | null): { OR?: Array<{ createdAt: { gt: Date } } | { createdAt: Date; id: { gt: string } }> } { return cursor === null ? {} : { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] }; }
function pageRows<T extends { createdAt: Date; id: string }>(rows: T[], limit: number): ExecutionProfilePage<T> { const hasNext = rows.length > limit; const items = hasNext ? rows.slice(0, limit) : rows; const last = items.at(-1); return { items, nextCursor: hasNext && last ? encodeCursor(last) : null }; }
export async function listCommerceExecutionProfiles(prisma: PrismaClient, tenant: TenantContext, page: ExecutionProfilePageInput = {}): Promise<ExecutionProfilePage<CommerceExecutionProfile>> { const limit = pageLimit(page.limit), cursor = decodeCursor(page.cursor); return withTenantTransaction(prisma, tenant, async (tx) => pageRows(await tx.commerceExecutionProfile.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 }), limit)); }
export async function getCommerceExecutionProfile(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceExecutionProfile> { assertUuid(id, "profileId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceExecutionProfile.findFirst({ where: { organizationId: tenant.organizationId, id } }); if (row === null) throw new ExecutionProfileNotFoundError(); return row; }); }

export function mapExecutionProfileDatabaseError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError();
  if (message.includes("OWNER_INVALID")) return new ExecutionProfileInvalidReferenceError("An ACTIVE owner member was not found.");
  if (message.includes("NOT_READY")) return new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_NOT_READY", "Execution Profile configuration is not ready.");
  if (message.includes("HASH_INVALID")) return new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_HASH_INVALID", "Execution Profile content hash is invalid.");
  if (message.includes("STATE_CONFLICT") || message.includes("CONTENT_IMMUTABLE") || message.includes("REASON_IMMUTABLE")) return new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_STATE_CONFLICT", "Execution Profile state or history is immutable.");
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new ExecutionProfileStateConflictError("COMMERCE_EXECUTION_PROFILE_CONFLICT", "An open Execution Profile already exists for targetKey and operationKey.");
  return error;
}
