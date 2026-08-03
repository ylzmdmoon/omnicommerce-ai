import { Inject, Injectable } from "@nestjs/common";
import type {
  AddCommerceOrderLineRequest,
  CommerceCapacityReservationListResponse,
  CommerceCapacityReservationResource,
  CommerceCapacityReservationResponse,
  CommerceOrderCommandResponse,
  CommerceOrderDetailResource,
  CommerceOrderLineResource,
  CommerceOrderListResponse,
  CommerceOrderReasonRequest,
  CommerceOrderResource,
  CommerceOrderResponse,
  CreateCommerceOrderRequest,
  RemoveCommerceOrderLineRequest,
  TenantContext,
  UpdateCommerceOrderLineRequest,
  UpdateCommerceOrderRequest
} from "@omnicommerce/contracts";
import {
  addCommerceOrderLine,
  cancelCommerceOrder,
  commitCommerceOrder,
  createCommerceOrder,
  getCapacityReservation,
  getCommerceOrder,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  listCommerceOrders,
  listOrderReservations,
  mapOrderDatabaseError,
  markCommerceOrderReady,
  OptimisticConcurrencyError,
  OrderInvalidReferenceError,
  OrderNotFoundError,
  OrderStateConflictError,
  OrderValidationError,
  rejectCommerceOrder,
  removeCommerceOrderLine,
  submitCommerceOrder,
  type OrderCommandResult,
  updateCommerceOrder,
  updateCommerceOrderLine
} from "@omnicommerce/database";
import type { CommerceCapacityReservation, CommerceOrder, CommerceOrderLine } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, invalidReference, resourceNotFound, validationFailed } from "../platform/platform.problem.js";

interface PageQuery { limit: number; cursor?: string }
type DetailedOrder = CommerceOrder & { lines: CommerceOrderLine[]; capacityReservations: CommerceCapacityReservation[] };

@Injectable()
export class OrderCommitmentService {
  constructor(@Inject(AuthPrismaService) private readonly prisma: AuthPrismaService) {}
  async create(t: TenantContext, k: string, i: CreateCommerceOrderRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => createCommerceOrder(this.prisma, t, k, i))); }
  async update(t: TenantContext, k: string, id: string, v: number, i: UpdateCommerceOrderRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => updateCommerceOrder(this.prisma, t, k, { id, expectedVersion: v, ...i }))); }
  async addLine(t: TenantContext, k: string, id: string, v: number, i: AddCommerceOrderLineRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => addCommerceOrderLine(this.prisma, t, k, { orderId: id, expectedVersion: v, ...i }))); }
  async updateLine(t: TenantContext, k: string, lineId: string, v: number, i: UpdateCommerceOrderLineRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => updateCommerceOrderLine(this.prisma, t, k, { lineId, expectedVersion: v, ...i }))); }
  async removeLine(t: TenantContext, k: string, lineId: string, v: number, i: RemoveCommerceOrderLineRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => removeCommerceOrderLine(this.prisma, t, k, { lineId, expectedVersion: v, lineExpectedVersion: i.lineExpectedVersion }))); }
  async ready(t: TenantContext, k: string, id: string, v: number): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => markCommerceOrderReady(this.prisma, t, k, { id, expectedVersion: v }))); }
  async submit(t: TenantContext, k: string, id: string, v: number): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => submitCommerceOrder(this.prisma, t, k, { id, expectedVersion: v }))); }
  async commit(t: TenantContext, k: string, id: string, v: number, i: CommerceOrderReasonRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => commitCommerceOrder(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async reject(t: TenantContext, k: string, id: string, v: number, i: CommerceOrderReasonRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => rejectCommerceOrder(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async cancel(t: TenantContext, k: string, id: string, v: number, i: CommerceOrderReasonRequest): Promise<CommerceOrderCommandResponse> { return response(await this.run(() => cancelCommerceOrder(this.prisma, t, k, { id, expectedVersion: v, reason: i.reason }))); }
  async orders(t: TenantContext, p: PageQuery): Promise<CommerceOrderListResponse> { const result = await this.run(() => listCommerceOrders(this.prisma, t, p)); return { data: result.items.map(summary), meta: { correlationId: t.correlationId, nextCursor: result.nextCursor } }; }
  async order(t: TenantContext, id: string): Promise<CommerceOrderResponse> { return { data: detail(await this.run(() => getCommerceOrder(this.prisma, t, id))), meta: { correlationId: t.correlationId } }; }
  async reservations(t: TenantContext, id: string): Promise<CommerceCapacityReservationListResponse> { return { data: (await this.run(() => listOrderReservations(this.prisma, t, id))).map(reservation), meta: { correlationId: t.correlationId } }; }
  async reservation(t: TenantContext, id: string): Promise<CommerceCapacityReservationResponse> { return { data: reservation(await this.run(() => getCapacityReservation(this.prisma, t, id))), meta: { correlationId: t.correlationId } }; }
  private async run<T>(operation: () => Promise<T>): Promise<T> { try { return await operation(); } catch (raw) { const error = mapOrderDatabaseError(raw); if (error instanceof OrderValidationError) throw validationFailed(error.message); if (error instanceof OrderInvalidReferenceError) throw invalidReference(error.message); if (error instanceof OrderNotFoundError) throw resourceNotFound(error.message); if (error instanceof OrderStateConflictError) throw codedConflict(error.code, "Order commitment governance conflict", error.message); if (error instanceof OptimisticConcurrencyError) throw concurrencyConflict(); if (error instanceof IdempotencyConflictError) throw idempotencyConflict(); if (error instanceof IdempotencyInProgressError) throw idempotencyInProgress(); throw error; } }
}

function response(value: OrderCommandResult): CommerceOrderCommandResponse { return { data: { id: value.id, resourceType: value.resourceType, status: value.status, version: value.aggregateVersion, orderId: value.orderId, orderContentHash: value.orderContentHash, lineId: value.lineId, lineVersion: value.lineVersion, reservationCount: value.reservationCount }, meta: { correlationId: value.correlationId } }; }
function summary(value: CommerceOrder): CommerceOrderResource { return { id: value.id, customerPartyId: value.customerPartyId, customerReference: value.customerReference, currencyCode: value.currencyCode.trim(), totalAmountMinor: value.totalAmountMinor.toString(), activeLineCount: value.activeLineCount, status: value.status, ownerMemberId: value.ownerMemberId, version: value.rowVersion, committedAt: value.committedAt?.toISOString() ?? null, cancelledAt: value.cancelledAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function line(value: CommerceOrderLine): CommerceOrderLineResource { return { id: value.id, orderId: value.orderId, lineNo: value.lineNo, offerId: value.offerId, priceDefinitionId: value.priceDefinitionId, capacityPlanId: value.capacityPlanId, unitQuantity: value.unitQuantity.toString(), capacityQuantity: value.capacityQuantity.toString(), currencyCode: value.currencyCode.trim(), unitAmountMinor: value.unitAmountMinor.toString(), lineAmountMinor: value.lineAmountMinor.toString(), status: value.status, version: value.rowVersion, sourceSnapshotHash: value.sourceSnapshotHash, lineContentHash: value.lineContentHash, removedAt: value.removedAt?.toISOString() ?? null }; }
function reservation(value: CommerceCapacityReservation): CommerceCapacityReservationResource { return { id: value.id, orderId: value.orderId, orderLineId: value.orderLineId, capacityPlanId: value.capacityPlanId, capacityModel: value.capacityModel, capacityUnitKey: value.capacityUnitKey, reservedQuantity: value.reservedQuantity.toString(), status: value.status, version: value.rowVersion, reservationHash: value.reservationHash, releasedAt: value.releasedAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function detail(value: DetailedOrder): CommerceOrderDetailResource { return { ...summary(value), orderPurpose: value.orderPurpose, orderContentHash: value.orderContentHash, reviewedByMemberId: value.reviewedByMemberId, reviewReason: value.reviewReason, rejectedAt: value.rejectedAt?.toISOString() ?? null, cancellationReason: value.cancellationReason, lines: value.lines.map(line), capacityReservations: value.capacityReservations.map(reservation) }; }
