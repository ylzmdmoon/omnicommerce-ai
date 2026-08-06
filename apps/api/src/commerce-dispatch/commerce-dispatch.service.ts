import { Inject, Injectable } from "@nestjs/common";
import type {
  AddCommerceAdapterDispatchLineRequest,
  CommerceAdapterDispatchCommandResponse,
  CommerceAdapterDispatchDetailResource,
  CommerceAdapterDispatchLineResource,
  CommerceAdapterDispatchListResponse,
  CommerceAdapterDispatchReasonRequest,
  CommerceAdapterDispatchResource,
  CommerceAdapterDispatchResponse,
  CommerceExecutionTicketListResponse,
  CommerceExecutionTicketResource,
  CommerceExecutionTicketSummaryResource,
  CommerceExecutionTicketResponse,
  CreateCommerceAdapterDispatchRequest,
  RemoveCommerceAdapterDispatchLineRequest,
  TenantContext,
  UpdateCommerceAdapterDispatchRequest
} from "@omnicommerce/contracts";
import {
  addCommerceAdapterDispatchLine,
  approveCommerceAdapterDispatch,
  cancelCommerceAdapterDispatch,
  createCommerceAdapterDispatch,
  DispatchInvalidReferenceError,
  DispatchNotFoundError,
  DispatchStateConflictError,
  DispatchValidationError,
  getCommerceAdapterDispatch,
  getCommerceExecutionTicket,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommerceAdapterDispatches,
  listCommerceExecutionTickets,
  mapDispatchDatabaseError,
  markCommerceAdapterDispatchReady,
  OptimisticConcurrencyError,
  queueCommerceAdapterDispatch,
  rejectCommerceAdapterDispatch,
  removeCommerceAdapterDispatchLine,
  submitCommerceAdapterDispatch,
  type DetailedCommerceAdapterDispatch,
  type DispatchCommandResult,
  updateCommerceAdapterDispatch
} from "@omnicommerce/database";
import type { CommerceAdapterDispatch, CommerceAdapterDispatchLine, CommerceExecutionTicket } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, invalidReference, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }

@Injectable()
export class CommerceDispatchService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}
  async create(t: TenantContext, k: string, i: CreateCommerceAdapterDispatchRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => createCommerceAdapterDispatch(this.prisma, t, k, i))); }
  async update(t: TenantContext, k: string, id: string, v: number, i: UpdateCommerceAdapterDispatchRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => updateCommerceAdapterDispatch(this.prisma, t, k, { id, expectedVersion: v, ...i }))); }
  async addLine(t: TenantContext, k: string, id: string, v: number, i: AddCommerceAdapterDispatchLineRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => addCommerceAdapterDispatchLine(this.prisma, t, k, { dispatchId: id, expectedVersion: v, orderLineId: i.orderLineId }))); }
  async removeLine(t: TenantContext, k: string, id: string, v: number, i: RemoveCommerceAdapterDispatchLineRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => removeCommerceAdapterDispatchLine(this.prisma, t, k, { lineId: id, expectedVersion: v, lineExpectedVersion: i.lineExpectedVersion }))); }
  async ready(t: TenantContext, k: string, id: string, v: number): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => markCommerceAdapterDispatchReady(this.prisma, t, k, { id, expectedVersion: v }))); }
  async submit(t: TenantContext, k: string, id: string, v: number): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => submitCommerceAdapterDispatch(this.prisma, t, k, { id, expectedVersion: v }))); }
  async approve(t: TenantContext, k: string, id: string, v: number, i: CommerceAdapterDispatchReasonRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => approveCommerceAdapterDispatch(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async reject(t: TenantContext, k: string, id: string, v: number, i: CommerceAdapterDispatchReasonRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => rejectCommerceAdapterDispatch(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async queue(t: TenantContext, k: string, id: string, v: number): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => queueCommerceAdapterDispatch(this.prisma, t, k, { id, expectedVersion: v }))); }
  async cancel(t: TenantContext, k: string, id: string, v: number, i: CommerceAdapterDispatchReasonRequest): Promise<CommerceAdapterDispatchCommandResponse> { return command(await this.run(() => cancelCommerceAdapterDispatch(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async dispatches(t: TenantContext, p: PageQuery): Promise<CommerceAdapterDispatchListResponse> { const result = await this.run(() => listCommerceAdapterDispatches(this.prisma, t, p)); return { data: result.items.map(dispatchSummary), meta: { correlationId: t.correlationId, nextCursor: result.nextCursor } }; }
  async dispatch(t: TenantContext, id: string): Promise<CommerceAdapterDispatchResponse> { return { data: dispatchDetail(await this.run(() => getCommerceAdapterDispatch(this.prisma, t, id))), meta: { correlationId: t.correlationId } }; }
  async tickets(t: TenantContext, p: PageQuery): Promise<CommerceExecutionTicketListResponse> { const result = await this.run(() => listCommerceExecutionTickets(this.prisma, t, p)); return { data: result.items.map(ticketSummary), meta: { correlationId: t.correlationId, nextCursor: result.nextCursor } }; }
  async ticket(t: TenantContext, id: string): Promise<CommerceExecutionTicketResponse> { return { data: ticketResource(await this.run(() => getCommerceExecutionTicket(this.prisma, t, id))), meta: { correlationId: t.correlationId } }; }
  private async run<T>(operation: () => Promise<T>): Promise<T> { try { return await operation(); } catch (raw) { const error = mapDispatchDatabaseError(raw); if (error instanceof DispatchValidationError) throw validationFailed(error.message); if (error instanceof DispatchInvalidReferenceError) throw invalidReference(error.message); if (error instanceof DispatchNotFoundError) throw resourceNotFound(error.message); if (error instanceof DispatchStateConflictError) throw codedConflict(error.code, "Dispatch governance conflict", error.message); if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict(); if (error instanceof IdempotencyConflictError) throw idempotencyConflict(); if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress(); throw error; } }
}

function command(value: DispatchCommandResult): CommerceAdapterDispatchCommandResponse { return { data: { id: value.id, resourceType: value.resourceType, status: value.status, version: value.aggregateVersion, dispatchId: value.dispatchId, dispatchManifestHash: value.dispatchManifestHash, dispatchContentHash: value.dispatchContentHash, lineId: value.lineId, lineVersion: value.lineVersion, ticketId: value.ticketId, ticketVersion: value.ticketVersion }, meta: { correlationId: value.correlationId } }; }
function dispatchSummary(value: CommerceAdapterDispatch): CommerceAdapterDispatchResource { return { id: value.id, orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: value.dispatchKey, operationKey: value.operationKey, targetKey: value.targetKey, ownerMemberId: value.ownerMemberId, status: value.status, version: value.rowVersion, approvedAt: value.approvedAt?.toISOString() ?? null, queuedAt: value.queuedAt?.toISOString() ?? null, cancelledAt: value.cancelledAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function lineResource(value: CommerceAdapterDispatchLine): CommerceAdapterDispatchLineResource { return { id: value.id, dispatchId: value.dispatchId, orderLineId: value.orderLineId, reservationId: value.reservationId, lineNo: value.lineNo, orderLineVersion: value.orderLineVersion, orderLineStatus: value.orderLineStatus, orderLineSourceSnapshotHash: value.orderLineSourceSnapshotHash, orderLineContentHash: value.orderLineContentHash, reservationVersion: value.reservationVersion, reservationStatus: value.reservationStatus, reservationHash: value.reservationHash, adapterRequestId: value.adapterRequestId, dispatchLineHash: value.dispatchLineHash, status: value.status, version: value.rowVersion, removedAt: value.removedAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function ticketSummary(value: CommerceExecutionTicket): CommerceExecutionTicketSummaryResource { return { id: value.id, dispatchId: value.dispatchId, ticketKey: value.ticketKey, status: value.status, version: value.rowVersion, queuedAt: value.queuedAt.toISOString(), cancelledAt: value.cancelledAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function ticketResource(value: CommerceExecutionTicket): CommerceExecutionTicketResource { return { id: value.id, dispatchId: value.dispatchId, ticketKey: value.ticketKey, status: value.status, version: value.rowVersion, dispatchVersion: value.dispatchVersion, dispatchContentHash: value.dispatchContentHash, dispatchManifestHash: value.dispatchManifestHash, ticketHash: value.ticketHash, queuedAt: value.queuedAt.toISOString(), cancelledAt: value.cancelledAt?.toISOString() ?? null, cancellationReason: value.cancellationReason, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function dispatchDetail(value: DetailedCommerceAdapterDispatch): CommerceAdapterDispatchDetailResource { return { ...dispatchSummary(value), dispatchParameters: value.dispatchParameters as Record<string, unknown>, orderVersion: value.orderVersion, orderStatus: value.orderStatus, orderContentHash: value.orderContentHash, adapterRequestVersion: value.adapterRequestVersion, adapterRequestStatus: value.adapterRequestStatus, adapterRequestPayloadHash: value.adapterRequestPayloadHash, dispatchManifestHash: value.dispatchManifestHash, dispatchContentHash: value.dispatchContentHash, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, cancellationReason: value.cancellationReason, lines: value.lines.map(lineResource), executionTicket: value.executionTicket === null ? null : ticketResource(value.executionTicket) }; }
