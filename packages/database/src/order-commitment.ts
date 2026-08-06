import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type CommerceCapacityPlan,
  type CommerceCapacityReservation,
  type CommerceOffer,
  type CommerceOrder,
  type CommerceOrderLine,
  type CommercePriceDefinition,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import {
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const INTEGER_PATTERN = /^(?:0|[1-9][0-9]*)$/u;
const DECIMAL_PATTERN = /^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/u;
const BIGINT_MAX = 2n ** 63n - 1n;
const EVENT_SOURCE = "/omnicommerce/order-commitment";

export type OrderStatus = "DRAFT" | "READY" | "PENDING_REVIEW" | "COMMITTED" | "REJECTED" | "CANCELLED";
export type OrderLineStatus = "ACTIVE" | "REMOVED";
export type ReservationStatus = "ACTIVE" | "RELEASED";

export interface CreateCommerceOrderInput {
  customerPartyId: string;
  customerReference?: string | null;
  orderPurpose: string;
  currencyCode: string;
  ownerMemberId: string;
}

export interface UpdateCommerceOrderInput {
  id: string;
  expectedVersion: number;
  customerPartyId?: string;
  customerReference?: string | null;
  orderPurpose?: string;
  ownerMemberId?: string;
}

export interface AddCommerceOrderLineInput {
  orderId: string;
  expectedVersion: number;
  priceDefinitionId: string;
  capacityPlanId: string;
  unitQuantity: string;
  capacityQuantity: string;
}

export interface UpdateCommerceOrderLineInput {
  lineId: string;
  expectedVersion: number;
  lineExpectedVersion: number;
  priceDefinitionId?: string;
  capacityPlanId?: string;
  unitQuantity?: string;
  capacityQuantity?: string;
}

export interface RemoveCommerceOrderLineInput {
  lineId: string;
  expectedVersion: number;
  lineExpectedVersion: number;
}

export interface VersionedOrderInput { id: string; expectedVersion: number }
export interface ReviewedOrderInput extends VersionedOrderInput { reason: string }
export interface CancelOrderInput extends VersionedOrderInput { reason: string }
export interface OrderCommandOptions { causationId?: string | null }
export interface OrderPageInput { limit?: number; cursor?: string }
export interface OrderPage<T> { items: T[]; nextCursor: string | null }

export interface OrderCommandResult extends Prisma.InputJsonObject {
  id: string;
  resourceType: "COMMERCE_ORDER" | "COMMERCE_ORDER_LINE";
  status: string;
  aggregateVersion: number;
  correlationId: string;
  orderId: string;
  orderContentHash: string;
  lineId: string | null;
  lineVersion: number | null;
  reservationCount: number;
}

export class OrderValidationError extends Error {
  constructor(message: string, readonly code = "VALIDATION_FAILED") {
    super(message);
    this.name = "OrderValidationError";
  }
}
export class OrderInvalidReferenceError extends Error {
  constructor(message: string) { super(message); this.name = "OrderInvalidReferenceError"; }
}
export class OrderNotFoundError extends Error {
  constructor(resource: string) { super(`${resource} was not found in the active organization.`); this.name = "OrderNotFoundError"; }
}
export class OrderStateConflictError extends Error {
  constructor(readonly code: string, message: string) { super(message); this.name = "OrderStateConflictError"; }
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) throw new OrderValidationError(`${field} must be a UUID.`);
}
function assertVersion(value: number, field = "expectedVersion"): void {
  if (!Number.isSafeInteger(value) || value < 1) throw new OrderValidationError(`${field} must be a positive safe integer.`);
}
function assertKey(value: string): void {
  if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) throw new OrderValidationError("Idempotency-Key must contain 1-128 safe characters.");
}
function normalizedText(value: string, field: string, minimum: number, maximum: number): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length < minimum || normalized.length > maximum) throw new OrderValidationError(`${field} must contain ${minimum}-${maximum} characters.`);
  return normalized;
}
function optionalReference(value: string | null | undefined): string | null {
  if (value == null) return null;
  return normalizedText(value, "customerReference", 1, 200);
}
function currency(value: string): string {
  const normalized = value.normalize("NFKC").trim().toUpperCase();
  if (!/^[A-Z]{3}$/u.test(normalized)) throw new OrderValidationError("currencyCode must contain three uppercase letters.");
  return normalized;
}
function integer(value: string, field: string): string {
  const normalized = value.normalize("NFKC").trim();
  if (!INTEGER_PATTERN.test(normalized)) throw new OrderValidationError(`${field} must be a positive decimal integer string.`);
  const parsed = BigInt(normalized);
  if (parsed <= 0n || parsed > BIGINT_MAX) throw new OrderValidationError(`${field} exceeds the positive PostgreSQL BIGINT range.`);
  return parsed.toString();
}
function decimal(value: string, field: string): string {
  const normalized = value.normalize("NFKC").trim();
  if (!DECIMAL_PATTERN.test(normalized)) throw new OrderValidationError(`${field} must be a positive decimal string with at most six fraction digits.`);
  const parsed = new Prisma.Decimal(normalized);
  if (!parsed.greaterThan(0)) throw new OrderValidationError(`${field} must be greater than zero.`);
  const [whole = "0", fraction = ""] = normalized.split(".");
  const cleanWhole = whole.replace(/^0+(?=[0-9])/u, "");
  const cleanFraction = fraction.replace(/0+$/u, "");
  if (cleanWhole.length > 24) throw new OrderValidationError(`${field} exceeds NUMERIC(30,6).`);
  return cleanFraction.length === 0 ? cleanWhole : `${cleanWhole}.${cleanFraction}`;
}
function reason(value: string, field = "reason"): string { return normalizedText(value, field, 1, 2000); }
function iso(value: Date | null): string | null { return value?.toISOString() ?? null; }
function decimalText(value: Prisma.Decimal | null): string | null { return value?.toString() ?? null; }
function options(value: OrderCommandOptions): { causationId?: string | null } { return value.causationId === undefined ? {} : { causationId: value.causationId }; }

async function activeMember(tx: Prisma.TransactionClient, organizationId: string, memberId: string): Promise<void> {
  const found = await tx.organizationMember.findFirst({ where: { organizationId, id: memberId, status: "ACTIVE" }, select: { id: true } });
  if (found === null) throw new OrderInvalidReferenceError("An ACTIVE Organization Member was not found.");
}
async function reviewer(tx: Prisma.TransactionClient, tenant: TenantContext): Promise<string> {
  if (tenant.actorId === null) throw new OrderValidationError("A human organization member is required for order review.");
  const found = await tx.organizationMember.findFirst({ where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" }, select: { id: true } });
  if (found === null) throw new OrderInvalidReferenceError("The actor is not an ACTIVE member of the organization.");
  return found.id;
}
async function activeParty(tx: Prisma.TransactionClient, organizationId: string, partyId: string): Promise<void> {
  const found = await tx.party.findFirst({ where: { organizationId, id: partyId, status: "ACTIVE" }, select: { id: true } });
  if (found === null) throw new OrderInvalidReferenceError("An ACTIVE customer Party was not found.");
}

async function lockOrder(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceOrder | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_order WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceOrder.findFirst({ where: { organizationId, id } }) : null;
}
async function lockOffers(tx: Prisma.TransactionClient, organizationId: string, ids: string[]): Promise<void> {
  for (const id of [...new Set(ids)].sort()) await tx.$queryRaw`SELECT id FROM commerce_offer WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
}
async function lockPrices(tx: Prisma.TransactionClient, organizationId: string, ids: string[]): Promise<void> {
  for (const id of [...new Set(ids)].sort()) await tx.$queryRaw`SELECT id FROM commerce_price_definition WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
}
async function lockCapacities(tx: Prisma.TransactionClient, organizationId: string, ids: string[]): Promise<void> {
  for (const id of [...new Set(ids)].sort()) await tx.$queryRaw`SELECT id FROM commerce_capacity_plan WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
}
async function lockLine(tx: Prisma.TransactionClient, organizationId: string, id: string): Promise<CommerceOrderLine | null> {
  const rows = await tx.$queryRaw<Array<{ id: string }>>`SELECT id FROM commerce_order_line WHERE organization_id=${organizationId}::uuid AND id=${id}::uuid FOR UPDATE`;
  return rows.length === 1 ? tx.commerceOrderLine.findFirst({ where: { organizationId, id } }) : null;
}

function orderLineCollection(lines: CommerceOrderLine[]): Array<{ lineId: string; lineNo: number; lineContentHash: string }> {
  return lines.filter((line) => line.status === "ACTIVE").sort((a, b) => a.lineNo - b.lineNo).map((line) => ({ lineId: line.id, lineNo: line.lineNo, lineContentHash: line.lineContentHash }));
}
function orderContent(order: Pick<CommerceOrder, "customerPartyId" | "customerReference" | "orderPurpose" | "currencyCode" | "totalAmountMinor" | "activeLineCount" | "ownerMemberId" | "status" | "reviewedByMemberId" | "reviewReason" | "committedAt" | "rejectedAt" | "cancelledAt" | "cancellationReason">, lines: CommerceOrderLine[]): Record<string, unknown> {
  return { customerPartyId: order.customerPartyId, customerReference: order.customerReference, orderPurpose: order.orderPurpose, currencyCode: order.currencyCode.trim(), totalAmountMinor: order.totalAmountMinor.toString(), activeLineCount: order.activeLineCount, ownerMemberId: order.ownerMemberId, status: order.status, lines: orderLineCollection(lines), reviewedByMemberId: order.reviewedByMemberId, reviewReason: order.reviewReason, committedAt: iso(order.committedAt), rejectedAt: iso(order.rejectedAt), cancelledAt: iso(order.cancelledAt), cancellationReason: order.cancellationReason };
}
function orderPayloadHash(order: CommerceOrder, lines: CommerceOrderLine[]): string {
  return canonicalJsonHash({ id: order.id, aggregateVersion: order.rowVersion, orderContentHash: order.orderContentHash, ...orderContent(order, lines) });
}
function lineSource(value: Pick<CommerceOrderLine, "offerId" | "offerVersion" | "offerStatus" | "offerContentHash" | "offerCatalogSnapshotHash" | "priceDefinitionId" | "priceVersion" | "priceStatus" | "priceKey" | "pricingModel" | "priceOfferSnapshotHash" | "priceContentHash" | "currencyCode" | "unitAmountMinor" | "priceBillingUnitKey" | "priceValidFrom" | "priceValidUntil" | "capacityPlanId" | "capacityVersion" | "capacityStatus" | "capacityKey" | "capacityModel" | "capacityUnitKey" | "capacityLimit" | "capacityOfferSnapshotHash" | "capacityContentHash" | "capacityWindowStart" | "capacityWindowEnd">): Record<string, unknown> {
  return { offerId: value.offerId, offerVersion: value.offerVersion, offerStatus: value.offerStatus, offerContentHash: value.offerContentHash, offerCatalogSnapshotHash: value.offerCatalogSnapshotHash, priceDefinitionId: value.priceDefinitionId, priceVersion: value.priceVersion, priceStatus: value.priceStatus, priceKey: value.priceKey, pricingModel: value.pricingModel, priceOfferSnapshotHash: value.priceOfferSnapshotHash, priceContentHash: value.priceContentHash, currencyCode: value.currencyCode.trim(), unitAmountMinor: value.unitAmountMinor.toString(), priceBillingUnitKey: value.priceBillingUnitKey, priceValidFrom: iso(value.priceValidFrom), priceValidUntil: iso(value.priceValidUntil), capacityPlanId: value.capacityPlanId, capacityVersion: value.capacityVersion, capacityStatus: value.capacityStatus, capacityKey: value.capacityKey, capacityModel: value.capacityModel, capacityUnitKey: value.capacityUnitKey, capacityLimit: decimalText(value.capacityLimit), capacityOfferSnapshotHash: value.capacityOfferSnapshotHash, capacityContentHash: value.capacityContentHash, capacityWindowStart: iso(value.capacityWindowStart), capacityWindowEnd: iso(value.capacityWindowEnd) };
}
function lineContent(value: Pick<CommerceOrderLine, "orderId" | "lineNo" | "unitQuantity" | "capacityQuantity" | "currencyCode" | "unitAmountMinor" | "lineAmountMinor" | "sourceSnapshotHash" | "status">): Record<string, unknown> {
  return { orderId: value.orderId, lineNo: value.lineNo, unitQuantity: value.unitQuantity.toString(), capacityQuantity: value.capacityQuantity.toString(), currencyCode: value.currencyCode.trim(), unitAmountMinor: value.unitAmountMinor.toString(), lineAmountMinor: value.lineAmountMinor.toString(), sourceSnapshotHash: value.sourceSnapshotHash, status: value.status };
}
function linePayloadHash(value: CommerceOrderLine): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, sourceSnapshotHash: value.sourceSnapshotHash, lineContentHash: value.lineContentHash, removedAt: iso(value.removedAt), ...lineContent(value) }); }
function reservationContent(value: Pick<CommerceCapacityReservation, "orderId" | "orderLineId" | "capacityPlanId" | "capacityModel" | "capacityUnitKey" | "reservedQuantity" | "status" | "releasedAt">): Record<string, unknown> {
  return { orderId: value.orderId, orderLineId: value.orderLineId, capacityPlanId: value.capacityPlanId, capacityModel: value.capacityModel, capacityUnitKey: value.capacityUnitKey, reservedQuantity: value.reservedQuantity.toString(), status: value.status, releasedAt: iso(value.releasedAt) };
}
function reservationPayloadHash(value: CommerceCapacityReservation): string { return canonicalJsonHash({ id: value.id, aggregateVersion: value.rowVersion, reservationHash: value.reservationHash, ...reservationContent(value) }); }

function validAt(start: Date | null, end: Date | null, now: Date): boolean { return (start === null || start <= now) && (end === null || end >= now); }
function assertSource(offer: CommerceOffer, price: CommercePriceDefinition, capacityPlan: CommerceCapacityPlan, currencyCode: string, now = new Date()): void {
  if (price.offerId !== offer.id || capacityPlan.offerId !== offer.id) throw new OrderInvalidReferenceError("Price and Capacity Plan must belong to the same Offer.");
  if (offer.status !== "APPROVED" || price.status !== "APPROVED" || capacityPlan.status !== "ACTIVE") throw new OrderStateConflictError("COMMERCE_ORDER_SOURCE_STATE_INVALID", "Order Lines require an APPROVED Offer, APPROVED Price Definition and ACTIVE Capacity Plan.");
  if (!(["FIXED", "INTERNAL_TRANSFER"] as const).includes(price.pricingModel as "FIXED" | "INTERNAL_TRANSFER") || price.amountMinor === null) throw new OrderStateConflictError("COMMERCE_ORDER_PRICE_INELIGIBLE", "Only FIXED and INTERNAL_TRANSFER prices can be used by this order foundation.");
  if (price.currencyCode?.trim() !== currencyCode) throw new OrderStateConflictError("COMMERCE_ORDER_CURRENCY_MISMATCH", "Order Line currency must match its Order.");
  if (!validAt(price.validFrom, price.validUntil, now) || !validAt(capacityPlan.windowStart, capacityPlan.windowEnd, now)) throw new OrderStateConflictError("COMMERCE_ORDER_SOURCE_WINDOW_INVALID", "A source validity window does not include the current transaction time.");
}
function assertFrozen(line: CommerceOrderLine, offer: CommerceOffer, price: CommercePriceDefinition, capacity: CommerceCapacityPlan): void {
  const valid = line.offerVersion === offer.rowVersion && line.offerStatus === offer.status && line.offerContentHash === offer.offerContentHash && line.offerCatalogSnapshotHash === offer.catalogSnapshotHash && line.priceVersion === price.rowVersion && line.priceStatus === price.status && line.priceKey === price.priceKey && line.pricingModel === price.pricingModel && line.priceOfferSnapshotHash === price.offerSnapshotHash && line.priceContentHash === price.priceContentHash && line.unitAmountMinor === price.amountMinor && line.capacityVersion === capacity.rowVersion && line.capacityStatus === capacity.status && line.capacityKey === capacity.capacityKey && line.capacityModel === capacity.capacityModel && line.capacityUnitKey === capacity.capacityUnitKey && line.capacityLimit?.toString() === capacity.capacityLimit?.toString() && line.capacityOfferSnapshotHash === capacity.offerSnapshotHash && line.capacityContentHash === capacity.capacityContentHash;
  if (!valid) throw new OrderStateConflictError("COMMERCE_ORDER_SOURCE_SNAPSHOT_STALE", "An Order Line source snapshot is stale.");
}

async function sourceRows(tx: Prisma.TransactionClient, organizationId: string, priceId: string, capacityId: string): Promise<{ offer: CommerceOffer; price: CommercePriceDefinition; capacity: CommerceCapacityPlan }> {
  const refs = await Promise.all([tx.commercePriceDefinition.findFirst({ where: { organizationId, id: priceId } }), tx.commerceCapacityPlan.findFirst({ where: { organizationId, id: capacityId } })]);
  if (refs[0] === null || refs[1] === null || refs[0].offerId !== refs[1].offerId) throw new OrderInvalidReferenceError("A Price Definition or Capacity Plan reference is invalid.");
  await lockOffers(tx, organizationId, [refs[0].offerId]);
  await lockPrices(tx, organizationId, [priceId]);
  await lockCapacities(tx, organizationId, [capacityId]);
  const [offer, price, capacity] = await Promise.all([tx.commerceOffer.findFirst({ where: { organizationId, id: refs[0].offerId } }), tx.commercePriceDefinition.findFirst({ where: { organizationId, id: priceId } }), tx.commerceCapacityPlan.findFirst({ where: { organizationId, id: capacityId } })]);
  if (offer === null || price === null || capacity === null) throw new OrderInvalidReferenceError("An Order Line source reference is invalid.");
  return { offer, price, capacity };
}

function lineData(order: CommerceOrder, lineNo: number, source: { offer: CommerceOffer; price: CommercePriceDefinition; capacity: CommerceCapacityPlan }, unitQuantity: string, capacityQuantity: string): Omit<Prisma.CommerceOrderLineUncheckedCreateInput, "id" | "organizationId" | "orderId" | "sourceSnapshotHash" | "lineContentHash" | "updatedAt"> {
  const unit = BigInt(unitQuantity);
  const unitAmount = source.price.amountMinor ?? 0n;
  const total = unitAmount * unit;
  if (total > BIGINT_MAX) throw new OrderValidationError("lineAmountMinor exceeds PostgreSQL BIGINT.");
  return { lineNo, offerId: source.offer.id, priceDefinitionId: source.price.id, capacityPlanId: source.capacity.id, unitQuantity: unit, capacityQuantity: new Prisma.Decimal(capacityQuantity), currencyCode: order.currencyCode.trim(), unitAmountMinor: unitAmount, lineAmountMinor: total, offerVersion: source.offer.rowVersion, offerStatus: source.offer.status, offerContentHash: source.offer.offerContentHash, offerCatalogSnapshotHash: source.offer.catalogSnapshotHash, priceVersion: source.price.rowVersion, priceStatus: source.price.status, priceKey: source.price.priceKey, pricingModel: source.price.pricingModel, priceOfferSnapshotHash: source.price.offerSnapshotHash, priceContentHash: source.price.priceContentHash, priceBillingUnitKey: source.price.billingUnitKey, priceValidFrom: source.price.validFrom, priceValidUntil: source.price.validUntil, capacityVersion: source.capacity.rowVersion, capacityStatus: source.capacity.status, capacityKey: source.capacity.capacityKey, capacityModel: source.capacity.capacityModel, capacityUnitKey: source.capacity.capacityUnitKey, capacityLimit: source.capacity.capacityLimit, capacityOfferSnapshotHash: source.capacity.offerSnapshotHash, capacityContentHash: source.capacity.capacityContentHash, capacityWindowStart: source.capacity.windowStart, capacityWindowEnd: source.capacity.windowEnd, status: "ACTIVE", rowVersion: 1, removedAt: null };
}

async function orderLines(tx: Prisma.TransactionClient, organizationId: string, orderId: string): Promise<CommerceOrderLine[]> { return tx.commerceOrderLine.findMany({ where: { organizationId, orderId }, orderBy: { lineNo: "asc" } }); }
function orderTotals(lines: CommerceOrderLine[]): { total: bigint; count: number } {
  return lines.filter((line) => line.status === "ACTIVE").reduce((result, line) => { const total = result.total + line.lineAmountMinor; if (total > BIGINT_MAX) throw new OrderValidationError("totalAmountMinor exceeds PostgreSQL BIGINT."); return { total, count: result.count + 1 }; }, { total: 0n, count: 0 });
}
async function updatedOrderHash(tx: Prisma.TransactionClient, order: CommerceOrder, patch: Partial<CommerceOrder> = {}): Promise<{ lines: CommerceOrderLine[]; hash: string; total: bigint; count: number }> {
  const lines = await orderLines(tx, order.organizationId, order.id); const totals = orderTotals(lines); const next = { ...order, ...patch, totalAmountMinor: totals.total, activeLineCount: totals.count } as CommerceOrder;
  return { lines, hash: canonicalJsonHash(orderContent(next, lines)), total: totals.total, count: totals.count };
}

export async function createCommerceOrder(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: CreateCommerceOrderInput, commandOptions: OrderCommandOptions = {}): Promise<OrderCommandResult> {
  assertKey(idempotencyKey); assertUuid(input.customerPartyId, "customerPartyId"); assertUuid(input.ownerMemberId, "ownerMemberId");
  const request = { customerPartyId: input.customerPartyId, customerReference: optionalReference(input.customerReference), orderPurpose: normalizedText(input.orderPurpose, "orderPurpose", 20, 4000), currencyCode: currency(input.currencyCode), ownerMemberId: input.ownerMemberId };
  const id = randomUUID(); let revisionHash = ""; let contentHash = "";
  const response: OrderCommandResult = { id, resourceType: "COMMERCE_ORDER", status: "DRAFT", aggregateVersion: 1, correlationId: tenant.correlationId, orderId: id, orderContentHash: "", lineId: null, lineVersion: null, reservationCount: 0 };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.order.create", idempotencyKey, request, responseStatus: 201, ...options(commandOptions), audit: () => ({ action: "COMMERCE_ORDER_CREATED", resourceType: "COMMERCE_ORDER", resourceId: id, summary: { status: "DRAFT", aggregateVersion: 1 } }), revision: () => ({ entityType: "COMMERCE_ORDER", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", status: "DRAFT" } }), event: () => ({ source: EVENT_SOURCE, type: "commerce.order.created.v1", subject: `commerce-order/${id}`, aggregateType: "COMMERCE_ORDER", aggregateId: id, aggregateVersion: 1, classification: "RESTRICTED", payload: { id, status: "DRAFT", aggregateVersion: 1, activeLineCount: 0, orderContentHash: contentHash } }), execute: async (tx) => {
    await activeParty(tx, tenant.organizationId, request.customerPartyId); await activeMember(tx, tenant.organizationId, request.ownerMemberId);
    const draft = { id, organizationId: tenant.organizationId, ...request, totalAmountMinor: 0n, activeLineCount: 0, status: "DRAFT" as const, rowVersion: 1, reviewedByMemberId: null, reviewReason: null, committedAt: null, rejectedAt: null, cancelledAt: null, cancellationReason: null, createdAt: new Date(), updatedAt: new Date(), orderContentHash: "" };
    contentHash = canonicalJsonHash(orderContent(draft, []));
    const created = await tx.commerceOrder.create({ data: { id, organizationId: tenant.organizationId, ...request, orderContentHash: contentHash } });
    revisionHash = orderPayloadHash(created, []); response.orderContentHash = contentHash; return response;
  } }).catch((error) => { throw mapOrderDatabaseError(error); });
}

export async function updateCommerceOrder(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: UpdateCommerceOrderInput, commandOptions: OrderCommandOptions = {}): Promise<OrderCommandResult> {
  assertKey(idempotencyKey); assertUuid(input.id, "orderId"); assertVersion(input.expectedVersion); if (input.customerPartyId !== undefined) assertUuid(input.customerPartyId, "customerPartyId"); if (input.ownerMemberId !== undefined) assertUuid(input.ownerMemberId, "ownerMemberId");
  const request = { id: input.id, expectedVersion: input.expectedVersion, ...(input.customerPartyId === undefined ? {} : { customerPartyId: input.customerPartyId }), ...(input.customerReference === undefined ? {} : { customerReference: optionalReference(input.customerReference) }), ...(input.orderPurpose === undefined ? {} : { orderPurpose: normalizedText(input.orderPurpose, "orderPurpose", 20, 4000) }), ...(input.ownerMemberId === undefined ? {} : { ownerMemberId: input.ownerMemberId }) };
  if (Object.keys(request).length === 2) throw new OrderValidationError("At least one mutable Order field is required.");
  let revisionHash = "", activeLineCount = 0; const response: OrderCommandResult = { id: input.id, resourceType: "COMMERCE_ORDER", status: "DRAFT", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId, orderId: input.id, orderContentHash: "", lineId: null, lineVersion: null, reservationCount: 0 };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.order.update", idempotencyKey, request, responseStatus: 200, ...options(commandOptions), audit: () => ({ action: "COMMERCE_ORDER_UPDATED", resourceType: "COMMERCE_ORDER", resourceId: input.id, summary: { status: "DRAFT", aggregateVersion: response.aggregateVersion } }), revision: () => ({ entityType: "COMMERCE_ORDER", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { operation: "UPDATE", status: "DRAFT" } }), event: () => ({ source: EVENT_SOURCE, type: "commerce.order.updated.v1", subject: `commerce-order/${input.id}`, aggregateType: "COMMERCE_ORDER", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "RESTRICTED", payload: { id: input.id, status: "DRAFT", aggregateVersion: response.aggregateVersion, activeLineCount, orderContentHash: response.orderContentHash } }), execute: async (tx) => {
    const order = await lockOrder(tx, tenant.organizationId, input.id); if (order === null) throw new OrderNotFoundError("Commerce Order"); if (order.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (order.status !== "DRAFT") throw new OrderStateConflictError("COMMERCE_ORDER_NOT_DRAFT", "Only DRAFT Orders can be updated.");
    const customerPartyId = request.customerPartyId ?? order.customerPartyId; const ownerMemberId = request.ownerMemberId ?? order.ownerMemberId; await activeParty(tx, tenant.organizationId, customerPartyId); await activeMember(tx, tenant.organizationId, ownerMemberId); const lines = await orderLines(tx, tenant.organizationId, order.id);
    activeLineCount = order.activeLineCount; const next = { ...order, customerPartyId, customerReference: request.customerReference === undefined ? order.customerReference : request.customerReference, orderPurpose: request.orderPurpose ?? order.orderPurpose, ownerMemberId, rowVersion: order.rowVersion + 1 };
    const hash = canonicalJsonHash(orderContent(next, lines)); const updated = await tx.commerceOrder.update({ where: { id: order.id }, data: { customerPartyId, customerReference: next.customerReference, orderPurpose: next.orderPurpose, ownerMemberId, orderContentHash: hash, rowVersion: { increment: 1 } } });
    revisionHash = orderPayloadHash(updated, lines); response.orderContentHash = hash; return response;
  } }).catch((error) => { throw mapOrderDatabaseError(error); });
}

export async function addCommerceOrderLine(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: AddCommerceOrderLineInput, commandOptions: OrderCommandOptions = {}): Promise<OrderCommandResult> {
  assertKey(idempotencyKey); assertUuid(input.orderId, "orderId"); assertUuid(input.priceDefinitionId, "priceDefinitionId"); assertUuid(input.capacityPlanId, "capacityPlanId"); assertVersion(input.expectedVersion); const request = { ...input, unitQuantity: integer(input.unitQuantity, "unitQuantity"), capacityQuantity: decimal(input.capacityQuantity, "capacityQuantity") };
  const lineId = randomUUID(); let orderRevisionHash = "", lineRevisionHash = "", lineContentHash = "", sourceSnapshotHash = "", lineNo = 0, activeLineCount = 0;
  const response: OrderCommandResult = { id: lineId, resourceType: "COMMERCE_ORDER_LINE", status: "ACTIVE", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId, orderId: input.orderId, orderContentHash: "", lineId, lineVersion: 1, reservationCount: 0 };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.order.line.add", idempotencyKey, request, responseStatus: 201, ...options(commandOptions), audit: () => [{ action: "COMMERCE_ORDER_LINE_ADDED", resourceType: "COMMERCE_ORDER_LINE", resourceId: lineId, summary: { orderId: input.orderId, lineNo, status: "ACTIVE", aggregateVersion: 1 } }, { action: "COMMERCE_ORDER_UPDATED", resourceType: "COMMERCE_ORDER", resourceId: input.orderId, summary: { status: "DRAFT", aggregateVersion: response.aggregateVersion } }], revision: () => [{ entityType: "COMMERCE_ORDER_LINE", entityId: lineId, entityVersion: 1, payloadHash: lineRevisionHash, changeSummary: { operation: "ADD", status: "ACTIVE" } }, { entityType: "COMMERCE_ORDER", entityId: input.orderId, entityVersion: response.aggregateVersion, payloadHash: orderRevisionHash, changeSummary: { operation: "LINE_ADD", status: "DRAFT" } }], event: () => [{ source: EVENT_SOURCE, type: "commerce.order.line.added.v1", subject: `commerce-order-line/${lineId}`, aggregateType: "COMMERCE_ORDER_LINE", aggregateId: lineId, aggregateVersion: 1, classification: "RESTRICTED", payload: { id: lineId, orderId: input.orderId, lineNo, status: "ACTIVE", aggregateVersion: 1, sourceSnapshotHash, lineContentHash } }, { source: EVENT_SOURCE, type: "commerce.order.updated.v1", subject: `commerce-order/${input.orderId}`, aggregateType: "COMMERCE_ORDER", aggregateId: input.orderId, aggregateVersion: response.aggregateVersion, classification: "RESTRICTED", payload: { id: input.orderId, status: "DRAFT", aggregateVersion: response.aggregateVersion, activeLineCount, orderContentHash: response.orderContentHash } }], execute: async (tx) => {
    const order = await lockOrder(tx, tenant.organizationId, input.orderId); if (order === null) throw new OrderNotFoundError("Commerce Order"); if (order.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (order.status !== "DRAFT") throw new OrderStateConflictError("COMMERCE_ORDER_NOT_DRAFT", "Order Lines can only be added to DRAFT Orders.");
    const source = await sourceRows(tx, tenant.organizationId, input.priceDefinitionId, input.capacityPlanId); assertSource(source.offer, source.price, source.capacity, order.currencyCode.trim());
    lineNo = (await tx.commerceOrderLine.aggregate({ where: { organizationId: tenant.organizationId, orderId: order.id }, _max: { lineNo: true } }))._max.lineNo ?? 0; lineNo += 1;
    const data = lineData(order, lineNo, source, request.unitQuantity, request.capacityQuantity); const draftLine = { id: lineId, organizationId: tenant.organizationId, orderId: order.id, ...data, sourceSnapshotHash: "", lineContentHash: "", createdAt: new Date(), updatedAt: new Date() } as CommerceOrderLine;
    sourceSnapshotHash = canonicalJsonHash(lineSource(draftLine)); draftLine.sourceSnapshotHash = sourceSnapshotHash; lineContentHash = canonicalJsonHash(lineContent(draftLine)); draftLine.lineContentHash = lineContentHash;
    const line = await tx.commerceOrderLine.create({ data: { id: lineId, organizationId: tenant.organizationId, orderId: order.id, ...data, sourceSnapshotHash, lineContentHash } });
    const aggregate = await updatedOrderHash(tx, order); const updated = await tx.commerceOrder.update({ where: { id: order.id }, data: { totalAmountMinor: aggregate.total, activeLineCount: aggregate.count, orderContentHash: aggregate.hash, rowVersion: { increment: 1 } } });
    const lines = await orderLines(tx, tenant.organizationId, order.id); activeLineCount = aggregate.count; orderRevisionHash = orderPayloadHash(updated, lines); lineRevisionHash = linePayloadHash(line); response.orderContentHash = aggregate.hash; return response;
  } }).catch((error) => { throw mapOrderDatabaseError(error); });
}

export async function updateCommerceOrderLine(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: UpdateCommerceOrderLineInput, commandOptions: OrderCommandOptions = {}): Promise<OrderCommandResult> {
  assertKey(idempotencyKey); assertUuid(input.lineId, "lineId"); assertVersion(input.expectedVersion); assertVersion(input.lineExpectedVersion, "lineExpectedVersion"); if (input.priceDefinitionId !== undefined) assertUuid(input.priceDefinitionId, "priceDefinitionId"); if (input.capacityPlanId !== undefined) assertUuid(input.capacityPlanId, "capacityPlanId");
  const request = { lineId: input.lineId, expectedVersion: input.expectedVersion, lineExpectedVersion: input.lineExpectedVersion, ...(input.priceDefinitionId === undefined ? {} : { priceDefinitionId: input.priceDefinitionId }), ...(input.capacityPlanId === undefined ? {} : { capacityPlanId: input.capacityPlanId }), ...(input.unitQuantity === undefined ? {} : { unitQuantity: integer(input.unitQuantity, "unitQuantity") }), ...(input.capacityQuantity === undefined ? {} : { capacityQuantity: decimal(input.capacityQuantity, "capacityQuantity") }) };
  if (Object.keys(request).length === 3) throw new OrderValidationError("At least one mutable Order Line field is required.");
  let orderId = "", orderRevisionHash = "", lineRevisionHash = "", lineContentHash = "", sourceSnapshotHash = "", lineNo = 0, activeLineCount = 0;
  const response: OrderCommandResult = { id: input.lineId, resourceType: "COMMERCE_ORDER_LINE", status: "ACTIVE", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId, orderId, orderContentHash: "", lineId: input.lineId, lineVersion: input.lineExpectedVersion + 1, reservationCount: 0 };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.order.line.update", idempotencyKey, request, responseStatus: 200, ...options(commandOptions), audit: () => [{ action: "COMMERCE_ORDER_LINE_UPDATED", resourceType: "COMMERCE_ORDER_LINE", resourceId: input.lineId, summary: { orderId, lineNo, status: "ACTIVE", aggregateVersion: response.lineVersion } }, { action: "COMMERCE_ORDER_UPDATED", resourceType: "COMMERCE_ORDER", resourceId: orderId, summary: { status: "DRAFT", aggregateVersion: response.aggregateVersion } }], revision: () => [{ entityType: "COMMERCE_ORDER_LINE", entityId: input.lineId, entityVersion: response.lineVersion ?? 0, payloadHash: lineRevisionHash, changeSummary: { operation: "UPDATE", status: "ACTIVE" } }, { entityType: "COMMERCE_ORDER", entityId: orderId, entityVersion: response.aggregateVersion, payloadHash: orderRevisionHash, changeSummary: { operation: "LINE_UPDATE", status: "DRAFT" } }], event: () => [{ source: EVENT_SOURCE, type: "commerce.order.line.updated.v1", subject: `commerce-order-line/${input.lineId}`, aggregateType: "COMMERCE_ORDER_LINE", aggregateId: input.lineId, aggregateVersion: response.lineVersion ?? 0, classification: "RESTRICTED", payload: { id: input.lineId, orderId, lineNo, status: "ACTIVE", aggregateVersion: response.lineVersion, sourceSnapshotHash, lineContentHash } }, { source: EVENT_SOURCE, type: "commerce.order.updated.v1", subject: `commerce-order/${orderId}`, aggregateType: "COMMERCE_ORDER", aggregateId: orderId, aggregateVersion: response.aggregateVersion, classification: "RESTRICTED", payload: { id: orderId, status: "DRAFT", aggregateVersion: response.aggregateVersion, activeLineCount, orderContentHash: response.orderContentHash } }], execute: async (tx) => {
    const ref = await tx.commerceOrderLine.findFirst({ where: { organizationId: tenant.organizationId, id: input.lineId } }); if (ref === null) throw new OrderNotFoundError("Commerce Order Line"); orderId = ref.orderId; response.orderId = orderId;
    const order = await lockOrder(tx, tenant.organizationId, orderId); if (order === null) throw new OrderNotFoundError("Commerce Order"); if (order.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (order.status !== "DRAFT") throw new OrderStateConflictError("COMMERCE_ORDER_NOT_DRAFT", "Order Lines can only be updated for DRAFT Orders.");
    const priceId = request.priceDefinitionId ?? ref.priceDefinitionId; const capacityId = request.capacityPlanId ?? ref.capacityPlanId; const source = await sourceRows(tx, tenant.organizationId, priceId, capacityId); const line = await lockLine(tx, tenant.organizationId, input.lineId); if (line === null) throw new OrderNotFoundError("Commerce Order Line"); if (line.rowVersion !== input.lineExpectedVersion) throw new OptimisticConcurrencyError(); if (line.status !== "ACTIVE") throw new OrderStateConflictError("COMMERCE_ORDER_LINE_REMOVED", "REMOVED Order Lines are immutable."); assertSource(source.offer, source.price, source.capacity, order.currencyCode.trim());
    lineNo = line.lineNo; const data = lineData(order, line.lineNo, source, request.unitQuantity ?? line.unitQuantity.toString(), request.capacityQuantity ?? line.capacityQuantity.toString()); const next = { ...line, ...data, rowVersion: line.rowVersion + 1 } as CommerceOrderLine; sourceSnapshotHash = canonicalJsonHash(lineSource(next)); next.sourceSnapshotHash = sourceSnapshotHash; lineContentHash = canonicalJsonHash(lineContent(next));
    const updatedLine = await tx.commerceOrderLine.update({ where: { id: line.id }, data: { ...data, sourceSnapshotHash, lineContentHash, rowVersion: { increment: 1 } } }); const aggregate = await updatedOrderHash(tx, order); const updatedOrder = await tx.commerceOrder.update({ where: { id: order.id }, data: { totalAmountMinor: aggregate.total, activeLineCount: aggregate.count, orderContentHash: aggregate.hash, rowVersion: { increment: 1 } } }); const lines = await orderLines(tx, tenant.organizationId, order.id);
    activeLineCount = aggregate.count; lineRevisionHash = linePayloadHash(updatedLine); orderRevisionHash = orderPayloadHash(updatedOrder, lines); response.orderContentHash = aggregate.hash; return response;
  } }).catch((error) => { throw mapOrderDatabaseError(error); });
}

export async function removeCommerceOrderLine(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: RemoveCommerceOrderLineInput, commandOptions: OrderCommandOptions = {}): Promise<OrderCommandResult> {
  assertKey(idempotencyKey); assertUuid(input.lineId, "lineId"); assertVersion(input.expectedVersion); assertVersion(input.lineExpectedVersion, "lineExpectedVersion"); const request = { ...input };
  let orderId = "", orderRevisionHash = "", lineRevisionHash = "", lineContentHash = "", sourceSnapshotHash = "", lineNo = 0, activeLineCount = 0;
  const response: OrderCommandResult = { id: input.lineId, resourceType: "COMMERCE_ORDER_LINE", status: "REMOVED", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId, orderId, orderContentHash: "", lineId: input.lineId, lineVersion: input.lineExpectedVersion + 1, reservationCount: 0 };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: "commerce.order.line.remove", idempotencyKey, request, responseStatus: 200, ...options(commandOptions), audit: () => [{ action: "COMMERCE_ORDER_LINE_REMOVED", resourceType: "COMMERCE_ORDER_LINE", resourceId: input.lineId, summary: { orderId, lineNo, status: "REMOVED", aggregateVersion: response.lineVersion } }, { action: "COMMERCE_ORDER_UPDATED", resourceType: "COMMERCE_ORDER", resourceId: orderId, summary: { status: "DRAFT", aggregateVersion: response.aggregateVersion } }], revision: () => [{ entityType: "COMMERCE_ORDER_LINE", entityId: input.lineId, entityVersion: response.lineVersion ?? 0, payloadHash: lineRevisionHash, changeSummary: { operation: "REMOVE", status: "REMOVED" } }, { entityType: "COMMERCE_ORDER", entityId: orderId, entityVersion: response.aggregateVersion, payloadHash: orderRevisionHash, changeSummary: { operation: "LINE_REMOVE", status: "DRAFT" } }], event: () => [{ source: EVENT_SOURCE, type: "commerce.order.line.removed.v1", subject: `commerce-order-line/${input.lineId}`, aggregateType: "COMMERCE_ORDER_LINE", aggregateId: input.lineId, aggregateVersion: response.lineVersion ?? 0, classification: "RESTRICTED", payload: { id: input.lineId, orderId, lineNo, status: "REMOVED", aggregateVersion: response.lineVersion, sourceSnapshotHash, lineContentHash } }, { source: EVENT_SOURCE, type: "commerce.order.updated.v1", subject: `commerce-order/${orderId}`, aggregateType: "COMMERCE_ORDER", aggregateId: orderId, aggregateVersion: response.aggregateVersion, classification: "RESTRICTED", payload: { id: orderId, status: "DRAFT", aggregateVersion: response.aggregateVersion, activeLineCount, orderContentHash: response.orderContentHash } }], execute: async (tx) => {
    const ref = await tx.commerceOrderLine.findFirst({ where: { organizationId: tenant.organizationId, id: input.lineId } }); if (ref === null) throw new OrderNotFoundError("Commerce Order Line"); orderId = ref.orderId; response.orderId = orderId; const order = await lockOrder(tx, tenant.organizationId, orderId); if (order === null) throw new OrderNotFoundError("Commerce Order"); if (order.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); if (order.status !== "DRAFT") throw new OrderStateConflictError("COMMERCE_ORDER_NOT_DRAFT", "Order Lines can only be removed from DRAFT Orders."); const line = await lockLine(tx, tenant.organizationId, input.lineId); if (line === null) throw new OrderNotFoundError("Commerce Order Line"); if (line.rowVersion !== input.lineExpectedVersion) throw new OptimisticConcurrencyError(); if (line.status !== "ACTIVE") throw new OrderStateConflictError("COMMERCE_ORDER_LINE_REMOVED", "Order Line is already removed.");
    lineNo = line.lineNo; sourceSnapshotHash = line.sourceSnapshotHash; const now = new Date(); const next = { ...line, status: "REMOVED" as const, rowVersion: line.rowVersion + 1, removedAt: now }; lineContentHash = canonicalJsonHash(lineContent(next)); const updatedLine = await tx.commerceOrderLine.update({ where: { id: line.id }, data: { status: "REMOVED", removedAt: now, lineContentHash, rowVersion: { increment: 1 } } }); const aggregate = await updatedOrderHash(tx, order); const updatedOrder = await tx.commerceOrder.update({ where: { id: order.id }, data: { totalAmountMinor: aggregate.total, activeLineCount: aggregate.count, orderContentHash: aggregate.hash, rowVersion: { increment: 1 } } }); const lines = await orderLines(tx, tenant.organizationId, order.id); activeLineCount = aggregate.count; lineRevisionHash = linePayloadHash(updatedLine); orderRevisionHash = orderPayloadHash(updatedOrder, lines); response.orderContentHash = aggregate.hash; return response;
  } }).catch((error) => { throw mapOrderDatabaseError(error); });
}

async function lockAndValidateOrderSources(tx: Prisma.TransactionClient, order: CommerceOrder): Promise<CommerceOrderLine[]> {
  const lines = await orderLines(tx, order.organizationId, order.id); const active = lines.filter((line) => line.status === "ACTIVE"); if (active.length < 1) throw new OrderStateConflictError("COMMERCE_ORDER_NO_ACTIVE_LINES", "Order requires at least one ACTIVE Line."); await lockOffers(tx, order.organizationId, active.map((line) => line.offerId)); await lockPrices(tx, order.organizationId, active.map((line) => line.priceDefinitionId)); await lockCapacities(tx, order.organizationId, active.map((line) => line.capacityPlanId));
  const [offers, prices, capacities] = await Promise.all([tx.commerceOffer.findMany({ where: { organizationId: order.organizationId, id: { in: active.map((line) => line.offerId) } } }), tx.commercePriceDefinition.findMany({ where: { organizationId: order.organizationId, id: { in: active.map((line) => line.priceDefinitionId) } } }), tx.commerceCapacityPlan.findMany({ where: { organizationId: order.organizationId, id: { in: active.map((line) => line.capacityPlanId) } } })]); const offerMap = new Map(offers.map((row) => [row.id, row])); const priceMap = new Map(prices.map((row) => [row.id, row])); const capacityMap = new Map(capacities.map((row) => [row.id, row]));
  const transactionTimes = await tx.$queryRaw<Array<{ now: Date }>>`SELECT transaction_timestamp() AS now`; const transactionTime = transactionTimes[0]?.now; if (transactionTime === undefined) throw new Error("Database transaction time was not returned.");
  for (const line of active) { const offer = offerMap.get(line.offerId), price = priceMap.get(line.priceDefinitionId), capacityPlan = capacityMap.get(line.capacityPlanId); if (!offer || !price || !capacityPlan) throw new OrderInvalidReferenceError("An Order Line source no longer exists."); assertSource(offer, price, capacityPlan, order.currencyCode.trim(), transactionTime); assertFrozen(line, offer, price, capacityPlan); if (canonicalJsonHash(lineSource(line)) !== line.sourceSnapshotHash || canonicalJsonHash(lineContent(line)) !== line.lineContentHash) throw new OrderStateConflictError("COMMERCE_ORDER_LINE_HASH_INVALID", "Order Line hash integrity validation failed."); }
  const totals = orderTotals(active); if (totals.count !== order.activeLineCount || totals.total !== order.totalAmountMinor || canonicalJsonHash(orderContent(order, lines)) !== order.orderContentHash) throw new OrderStateConflictError("COMMERCE_ORDER_AGGREGATE_INVALID", "Order totals, line count, or content hash is inconsistent."); return lines;
}

type OrderTransition = "READY" | "SUBMIT" | "COMMIT" | "REJECT" | "CANCEL";
async function transitionOrder(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, kind: OrderTransition, input: VersionedOrderInput | ReviewedOrderInput | CancelOrderInput, commandOptions: OrderCommandOptions = {}): Promise<OrderCommandResult> {
  assertKey(idempotencyKey); assertUuid(input.id, "orderId"); assertVersion(input.expectedVersion); const normalizedReason = ["COMMIT", "REJECT", "CANCEL"].includes(kind) ? reason((input as ReviewedOrderInput).reason, kind === "CANCEL" ? "cancellationReason" : "reviewReason") : null; const target: OrderStatus = kind === "READY" ? "READY" : kind === "SUBMIT" ? "PENDING_REVIEW" : kind === "COMMIT" ? "COMMITTED" : kind === "REJECT" ? "REJECTED" : "CANCELLED"; const request = { id: input.id, expectedVersion: input.expectedVersion, ...(normalizedReason === null ? {} : { reason: normalizedReason }) };
  let previousStatus = "", orderRevisionHash = "", activeLineCount = 0; const reservationRevisions: Array<{ row: CommerceCapacityReservation; hash: string }> = []; const response: OrderCommandResult = { id: input.id, resourceType: "COMMERCE_ORDER", status: target, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId, orderId: input.id, orderContentHash: "", lineId: null, lineVersion: null, reservationCount: 0 };
  return executeIdempotentKernelCommand(prisma, { tenant, scope: `commerce.order.${kind.toLowerCase()}`, idempotencyKey, request, responseStatus: 200, ...options(commandOptions), audit: () => [{ action: "COMMERCE_ORDER_STATUS_CHANGED", resourceType: "COMMERCE_ORDER", resourceId: input.id, summary: { previousStatus, status: target, aggregateVersion: response.aggregateVersion } }, ...reservationRevisions.map(({ row }) => ({ action: row.status === "ACTIVE" ? "COMMERCE_CAPACITY_RESERVATION_CREATED" : "COMMERCE_CAPACITY_RESERVATION_RELEASED", resourceType: "COMMERCE_CAPACITY_RESERVATION", resourceId: row.id, summary: { orderId: row.orderId, status: row.status, aggregateVersion: row.rowVersion } }))], revision: () => [{ entityType: "COMMERCE_ORDER", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: orderRevisionHash, changeSummary: { previousStatus, status: target } }, ...reservationRevisions.map(({ row, hash }) => ({ entityType: "COMMERCE_CAPACITY_RESERVATION", entityId: row.id, entityVersion: row.rowVersion, payloadHash: hash, changeSummary: { status: row.status } }))], event: () => [{ source: EVENT_SOURCE, type: "commerce.order.status.changed.v1", subject: `commerce-order/${input.id}`, aggregateType: "COMMERCE_ORDER", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "RESTRICTED", payload: { id: input.id, status: target, aggregateVersion: response.aggregateVersion, activeLineCount, orderContentHash: response.orderContentHash } }, ...reservationRevisions.map(({ row }) => ({ source: EVENT_SOURCE, type: row.status === "ACTIVE" ? "commerce.capacity.reservation.created.v1" : "commerce.capacity.reservation.released.v1", subject: `commerce-capacity-reservation/${row.id}`, aggregateType: "COMMERCE_CAPACITY_RESERVATION", aggregateId: row.id, aggregateVersion: row.rowVersion, classification: "RESTRICTED", payload: { id: row.id, orderId: row.orderId, orderLineId: row.orderLineId, capacityPlanId: row.capacityPlanId, status: row.status, aggregateVersion: row.rowVersion, reservationHash: row.reservationHash } }))], execute: async (tx) => {
    const order = await lockOrder(tx, tenant.organizationId, input.id); if (order === null) throw new OrderNotFoundError("Commerce Order"); if (order.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError(); previousStatus = order.status; const valid = (kind === "READY" && order.status === "DRAFT") || (kind === "SUBMIT" && order.status === "READY") || ((kind === "COMMIT" || kind === "REJECT") && order.status === "PENDING_REVIEW") || (kind === "CANCEL" && order.status === "COMMITTED"); if (!valid) throw new OrderStateConflictError("COMMERCE_ORDER_STATE_CONFLICT", `Order cannot transition from ${order.status} to ${target}.`);
    const lines = kind === "REJECT" || kind === "CANCEL" ? await orderLines(tx, tenant.organizationId, order.id) : await lockAndValidateOrderSources(tx, order); activeLineCount = order.activeLineCount; const member = kind === "COMMIT" || kind === "REJECT" ? await reviewer(tx, tenant) : null; const now = new Date(); const patch: Partial<CommerceOrder> = { status: target, rowVersion: order.rowVersion + 1, ...(member === null ? {} : { reviewedByMemberId: member, reviewReason: normalizedReason }), ...(kind === "COMMIT" ? { committedAt: now } : {}), ...(kind === "REJECT" ? { rejectedAt: now } : {}), ...(kind === "CANCEL" ? { cancelledAt: now, cancellationReason: normalizedReason } : {}) }; const hash = canonicalJsonHash(orderContent({ ...order, ...patch } as CommerceOrder, lines)); const updated = await tx.commerceOrder.update({ where: { id: order.id }, data: { status: target, rowVersion: { increment: 1 }, orderContentHash: hash, ...(member === null ? {} : { reviewedByMemberId: member, reviewReason: normalizedReason }), ...(kind === "COMMIT" ? { committedAt: now } : {}), ...(kind === "REJECT" ? { rejectedAt: now } : {}), ...(kind === "CANCEL" ? { cancelledAt: now, cancellationReason: normalizedReason } : {}) } });
    if (kind === "COMMIT") { for (const line of lines.filter((row) => row.status === "ACTIVE").sort((a, b) => a.lineNo - b.lineNo)) { const reservationId = randomUUID(); const draft = { id: reservationId, organizationId: tenant.organizationId, orderId: order.id, orderLineId: line.id, capacityPlanId: line.capacityPlanId, capacityModel: line.capacityModel, capacityUnitKey: line.capacityUnitKey, reservedQuantity: line.capacityQuantity, status: "ACTIVE" as const, rowVersion: 1, reservationHash: "", releasedAt: null, createdAt: now, updatedAt: now }; const reservationHash = canonicalJsonHash(reservationContent(draft)); const created = await tx.commerceCapacityReservation.create({ data: { id: reservationId, organizationId: tenant.organizationId, orderId: order.id, orderLineId: line.id, capacityPlanId: line.capacityPlanId, capacityModel: line.capacityModel, capacityUnitKey: line.capacityUnitKey, reservedQuantity: line.capacityQuantity, reservationHash } }); reservationRevisions.push({ row: created, hash: reservationPayloadHash(created) }); } }
    if (kind === "CANCEL") { const reservations = await tx.commerceCapacityReservation.findMany({ where: { organizationId: tenant.organizationId, orderId: order.id, status: "ACTIVE" }, orderBy: { id: "asc" } }); await lockCapacities(tx, tenant.organizationId, reservations.map((row) => row.capacityPlanId)); for (const reservation of reservations) { await tx.$queryRaw`SELECT id FROM commerce_capacity_reservation WHERE organization_id=${tenant.organizationId}::uuid AND id=${reservation.id}::uuid FOR UPDATE`; const next = { ...reservation, status: "RELEASED" as const, rowVersion: reservation.rowVersion + 1, releasedAt: now }; const reservationHash = canonicalJsonHash(reservationContent(next)); const released = await tx.commerceCapacityReservation.update({ where: { id: reservation.id }, data: { status: "RELEASED", releasedAt: now, reservationHash, rowVersion: { increment: 1 } } }); reservationRevisions.push({ row: released, hash: reservationPayloadHash(released) }); } }
    const currentLines = await orderLines(tx, tenant.organizationId, order.id); orderRevisionHash = orderPayloadHash(updated, currentLines); response.orderContentHash = hash; response.reservationCount = reservationRevisions.length; return response;
  } }).catch((error) => { throw mapOrderDatabaseError(error); });
}

export const markCommerceOrderReady = (p: PrismaClient, t: TenantContext, k: string, i: VersionedOrderInput, o: OrderCommandOptions = {}): Promise<OrderCommandResult> => transitionOrder(p, t, k, "READY", i, o);
export const submitCommerceOrder = (p: PrismaClient, t: TenantContext, k: string, i: VersionedOrderInput, o: OrderCommandOptions = {}): Promise<OrderCommandResult> => transitionOrder(p, t, k, "SUBMIT", i, o);
export const commitCommerceOrder = (p: PrismaClient, t: TenantContext, k: string, i: ReviewedOrderInput, o: OrderCommandOptions = {}): Promise<OrderCommandResult> => transitionOrder(p, t, k, "COMMIT", i, o);
export const rejectCommerceOrder = (p: PrismaClient, t: TenantContext, k: string, i: ReviewedOrderInput, o: OrderCommandOptions = {}): Promise<OrderCommandResult> => transitionOrder(p, t, k, "REJECT", i, o);
export const cancelCommerceOrder = (p: PrismaClient, t: TenantContext, k: string, i: CancelOrderInput, o: OrderCommandOptions = {}): Promise<OrderCommandResult> => transitionOrder(p, t, k, "CANCEL", i, o);

type Cursor = { createdAt: string; id: string };
function pageLimit(value?: number): number { const result = value ?? 50; if (!Number.isInteger(result) || result < 1 || result > 100) throw new OrderValidationError("limit must be an integer from 1 to 100."); return result; }
function encode(value: { createdAt: Date; id: string }): string { return Buffer.from(JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id }), "utf8").toString("base64url"); }
function decode(value?: string): Cursor | null { if (value === undefined) return null; try { const parsed = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Cursor; if (!UUID_PATTERN.test(parsed.id) || Number.isNaN(Date.parse(parsed.createdAt))) throw new Error(); return parsed; } catch { throw new OrderValidationError("cursor is invalid."); } }
function cursorWhere(cursor: Cursor | null): { OR?: Array<{ createdAt: { gt: Date } } | { createdAt: Date; id: { gt: string } }> } { return cursor === null ? {} : { OR: [{ createdAt: { gt: new Date(cursor.createdAt) } }, { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }] }; }
function resultPage<T extends { createdAt: Date; id: string }>(rows: T[], size: number): OrderPage<T> { const more = rows.length > size; const items = more ? rows.slice(0, size) : rows; const last = items.at(-1); return { items, nextCursor: more && last ? encode(last) : null }; }

export async function listCommerceOrders(prisma: PrismaClient, tenant: TenantContext, input: OrderPageInput = {}): Promise<OrderPage<CommerceOrder>> { const size = pageLimit(input.limit), cursor = decode(input.cursor); return withTenantTransaction(prisma, tenant, async (tx) => resultPage(await tx.commerceOrder.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: size + 1 }), size)); }
export async function getCommerceOrder(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceOrder & { lines: CommerceOrderLine[]; capacityReservations: CommerceCapacityReservation[] }> { assertUuid(id, "orderId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceOrder.findFirst({ where: { organizationId: tenant.organizationId, id }, include: { lines: { orderBy: { lineNo: "asc" } }, capacityReservations: { orderBy: { createdAt: "asc" } } } }); if (row === null) throw new OrderNotFoundError("Commerce Order"); return row; }); }
export async function listOrderReservations(prisma: PrismaClient, tenant: TenantContext, orderId: string): Promise<CommerceCapacityReservation[]> { assertUuid(orderId, "orderId"); return withTenantTransaction(prisma, tenant, async (tx) => { const found = await tx.commerceOrder.findFirst({ where: { organizationId: tenant.organizationId, id: orderId }, select: { id: true } }); if (found === null) throw new OrderNotFoundError("Commerce Order"); return tx.commerceCapacityReservation.findMany({ where: { organizationId: tenant.organizationId, orderId }, orderBy: { createdAt: "asc" } }); }); }
export async function getCapacityReservation(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<CommerceCapacityReservation> { assertUuid(id, "reservationId"); return withTenantTransaction(prisma, tenant, async (tx) => { const row = await tx.commerceCapacityReservation.findFirst({ where: { organizationId: tenant.organizationId, id } }); if (row === null) throw new OrderNotFoundError("Commerce Capacity Reservation"); return row; }); }

export function mapOrderDatabaseError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("CW004FD_ORDER_HAS_OPEN_DISPATCH")) return new OrderStateConflictError("COMMERCE_ORDER_HAS_OPEN_DISPATCH", "The COMMITTED Order has an open Adapter Dispatch.");
  if (message.includes("VERSION_CONFLICT")) return new OptimisticConcurrencyError();
  if (message.includes("ORDER_AGGREGATE_INVALID")) return new OrderStateConflictError("COMMERCE_ORDER_AGGREGATE_INVALID", "Order totals and active Line count must match the ACTIVE Line collection.");
  if (message.includes("CAPACITY_LIMIT_EXCEEDED")) return new OrderStateConflictError("COMMERCE_CAPACITY_LIMIT_EXCEEDED", "The Capacity Plan cannot satisfy this commitment.");
  if (message.includes("PRICE_HAS_OPEN_ORDERS")) return new OrderStateConflictError("COMMERCE_PRICE_HAS_OPEN_ORDERS", "Price Definition cannot be archived while open Orders reference it.");
  if (message.includes("CAPACITY_HAS_OPEN_ORDERS_OR_RESERVATIONS")) return new OrderStateConflictError("COMMERCE_CAPACITY_HAS_OPEN_ORDERS_OR_RESERVATIONS", "Capacity Plan cannot be retired while open Orders or active Reservations reference it.");
  if (message.includes("SOURCE_WINDOW_INVALID")) return new OrderStateConflictError("COMMERCE_ORDER_SOURCE_WINDOW_INVALID", "A source validity window does not include the current transaction time.");
  if (message.includes("PRICE_INELIGIBLE")) return new OrderStateConflictError("COMMERCE_ORDER_PRICE_INELIGIBLE", "The Price Definition is not eligible for direct Order commitment.");
  if (message.includes("SOURCE_STATE_INVALID") || message.includes("SOURCE_SNAPSHOT_STALE")) return new OrderStateConflictError("COMMERCE_ORDER_SOURCE_STATE_INVALID", "An Order source is not in the required governed state.");
  if (message.includes("NOT_READY") || message.includes("NOT_COMMITTABLE") || message.includes("RESERVATION_INCOMPLETE") || message.includes("RESERVATION_NOT_RELEASED")) return new OrderStateConflictError("COMMERCE_ORDER_STATE_CONFLICT", "Order aggregate invariants are not satisfied.");
  if (message.includes("HASH_INVALID") || message.includes("REVISION_INVALID")) return new OrderStateConflictError("COMMERCE_ORDER_HASH_INTEGRITY_CONFLICT", "Order commitment hash integrity validation failed.");
  if (message.includes("ORDER_NOT_DRAFT") || message.includes("STATE_CONFLICT") || message.includes("IMMUTABLE") || message.includes("DELETE_FORBIDDEN")) return new OrderStateConflictError("COMMERCE_ORDER_RESOURCE_STATE_CONFLICT", "The governed Order resource cannot be changed in its current state.");
  if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002") return new OrderStateConflictError("COMMERCE_ORDER_RESOURCE_CONFLICT", "An Order uniqueness constraint conflicted.");
  if (error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2003" || error.code === "P2025")) return new OrderInvalidReferenceError("An Order reference is invalid for the active organization.");
  return error;
}
