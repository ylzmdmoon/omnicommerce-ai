import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import {
  addCommerceAdapterDispatchLine,
  addCommerceOrderLine,
  approveCommerceAdapterDispatch,
  cancelCommerceAdapterDispatch,
  cancelCommerceOrder,
  commitCommerceOrder,
  createCommerceAdapterDispatch,
  createCommerceAdapterRequest,
  createCommerceOrder,
  markCommerceAdapterDispatchReady,
  markCommerceOrderReady,
  OptimisticConcurrencyError,
  Prisma,
  PrismaClient,
  queueCommerceAdapterDispatch,
  rejectCommerceAdapterDispatch,
  removeCommerceAdapterDispatchLine,
  submitCommerceAdapterDispatch,
  submitCommerceOrder,
  updateCommerceAdapterDispatch,
  withTenantTransaction
} from "@omnicommerce/database";
import { createApprovedCommerceIntent, createApprovedPriceAndActiveCapacityForAdapter, createCommercialTestFixture, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
let database: TemporaryPostgresDatabase; let prisma: PrismaClient; let countryId: string;
const kernel = (organizationId: string): Promise<number[]> => Promise.all([prisma.auditEvent.count({ where: { organizationId } }), prisma.entityRevision.count({ where: { organizationId } }), prisma.outboxEvent.count({ where: { organizationId } }), prisma.idempotencyRecord.count({ where: { organizationId } })]);

interface Fixture { commercial: CommercialTestFixture; orderId: string; orderLineId: string; adapterRequestId: string; dispatchId: string; dispatchVersion: number }
async function fixture(prefix: string, createDispatch = true): Promise<Fixture> {
  const commercial = await createCommercialTestFixture(prisma, countryId, prefix);
  const source = await createApprovedPriceAndActiveCapacityForAdapter(prisma, commercial);
  const party = await prisma.party.create({ data: { organizationId: commercial.organizationId, code: `DISPATCH_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: "Synthetic dispatch customer" } });
  const order = await createCommerceOrder(prisma, commercial.context, randomUUID(), { customerPartyId: party.id, customerReference: "DISPATCH-001", orderPurpose: "Create a governed committed order for internal dispatch authorization.", currencyCode: "USD", ownerMemberId: commercial.memberId });
  const added = await addCommerceOrderLine(prisma, commercial.context, randomUUID(), { orderId: order.id, expectedVersion: 1, priceDefinitionId: source.priceDefinitionId, capacityPlanId: source.capacityPlanId, unitQuantity: "2", capacityQuantity: "3.5" });
  let state = await markCommerceOrderReady(prisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: added.aggregateVersion });
  state = await submitCommerceOrder(prisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: state.aggregateVersion });
  await commitCommerceOrder(prisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: state.aggregateVersion, reason: "Human approval for a governed internal dispatch fixture." });
  if (!createDispatch) return { commercial, orderId: order.id, orderLineId: added.lineId!, adapterRequestId: source.adapterRequestId, dispatchId: "", dispatchVersion: 0 };
  const dispatch = await createCommerceAdapterDispatch(prisma, commercial.context, randomUUID(), { orderId: order.id, adapterRequestId: source.adapterRequestId, dispatchKey: `dispatch.${randomUUID().replaceAll("-", "")}`, operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { businessMode: "synthetic", mappingProfileKey: "order.v1" }, ownerMemberId: commercial.memberId });
  return { commercial, orderId: order.id, orderLineId: added.lineId!, adapterRequestId: source.adapterRequestId, dispatchId: dispatch.id, dispatchVersion: dispatch.aggregateVersion };
}
async function addDispatchLine(value: Fixture): Promise<string> { const result = await addCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { dispatchId: value.dispatchId, expectedVersion: value.dispatchVersion, orderLineId: value.orderLineId }); value.dispatchVersion = result.aggregateVersion; return result.lineId!; }
async function approveDispatch(value: Fixture): Promise<void> { await addDispatchLine(value); let state = await markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }); state = await submitCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: state.aggregateVersion }); state = await approveCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: state.aggregateVersion, reason: "Human approval for internal queue authorization only." }); value.dispatchVersion = state.aggregateVersion; }
async function queueDispatch(value: Fixture): Promise<string> { await approveDispatch(value); const queued = await queueCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }); value.dispatchVersion = queued.aggregateVersion; return queued.ticketId!; }
function leafStrings(value: unknown): string[] { if (typeof value === "string") return [value]; if (Array.isArray(value)) return value.flatMap(leafStrings); if (value !== null && typeof value === "object") return Object.values(value as Record<string, unknown>).flatMap(leafStrings); return []; }

beforeAll(async () => { database = await createTemporaryPostgresDatabase({ prefix: "cw004fd1_db", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) }); prisma = new PrismaClient({ datasourceUrl: database.databaseUrl }); await prisma.$connect(); countryId = (await prisma.country.create({ data: { alpha2: "XD", alpha3: "XXD", numericCode: "991", name: "Synthetic Dispatch Country" } })).id; }, 120_000);
afterAll(async () => { try { await prisma?.$disconnect(); } finally { await database?.drop(); } }, 120_000);

describe("CW-004F-D1 Dispatch Authorization and Queue foundation", () => {
  it("installs one D1 migration, four permissions and three FORCE-RLS tables without execution runtime models", async () => {
    expect(await prisma.permission.count({ where: { key: { in: ["commerce-dispatch:view", "commerce-dispatch:manage", "commerce-dispatch:review", "commerce-dispatch:queue"] } } })).toBe(4);
    const rows = await prisma.$queryRaw<Array<{ name: string; enabled: boolean; forced: boolean }>>`SELECT relname name,relrowsecurity enabled,relforcerowsecurity forced FROM pg_class WHERE relname=ANY(ARRAY['commerce_adapter_dispatch','commerce_adapter_dispatch_line','commerce_execution_ticket']) ORDER BY relname`;
    expect(rows).toEqual([{ name: "commerce_adapter_dispatch", enabled: true, forced: true }, { name: "commerce_adapter_dispatch_line", enabled: true, forced: true }, { name: "commerce_execution_ticket", enabled: true, forced: true }]);
    const schema = readFileSync(fileURLToPath(new URL("../../../prisma/schema.prisma", import.meta.url)), "utf8"); for (const forbidden of ["model Credential", "model Secret", "model ConnectorToken", "model ExternalResponse", "model ExecutionAttempt"]) expect(schema).not.toContain(forbidden);
  });

  it("creates and replays a canonical DRAFT while freezing the Adapter EntityRevision payload hash", async () => {
    const value = await fixture("cw004fdcreate", false); const key = randomUUID(); const before = await kernel(value.commercial.organizationId); const input = { orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: "  DISPATCH.Primary  ", operationKey: " ORDER.Upsert ", targetKey: " ERP.Primary ", dispatchParameters: { mappingProfileKey: "order.v1", businessMode: "synthetic" }, ownerMemberId: value.commercial.memberId };
    const first = await createCommerceAdapterDispatch(prisma, value.commercial.context, key, input); const replay = await createCommerceAdapterDispatch(prisma, value.commercial.context, key, { ...input, dispatchKey: "dispatch.primary", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { businessMode: "synthetic", mappingProfileKey: "order.v1" } }); expect(replay).toEqual(first);
    const stored = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: first.id } }); const adapterRevision = await prisma.entityRevision.findUniqueOrThrow({ where: { organizationId_entityType_entityId_entityVersion: { organizationId: value.commercial.organizationId, entityType: "COMMERCE_ADAPTER_REQUEST", entityId: value.adapterRequestId, entityVersion: stored.adapterRequestVersion } } }); expect(stored).toMatchObject({ status: "DRAFT", rowVersion: 1, dispatchKey: "dispatch.primary", operationKey: "order.upsert", targetKey: "erp.primary", adapterRequestPayloadHash: adapterRevision.payloadHash }); expect((await kernel(value.commercial.organizationId)).map((count, index) => count - before[index]!)).toEqual([1, 1, 1, 1]);
  }, 60_000);

  it("rejects non-COMMITTED Orders, non-COMPLETED Adapter Requests and forbidden parameter keys atomically", async () => {
    const value = await fixture("cw004fdbounds", false); const draftOrder = await createCommerceOrder(prisma, value.commercial.context, randomUUID(), { customerPartyId: (await prisma.commerceOrder.findUniqueOrThrow({ where: { id: value.orderId } })).customerPartyId, orderPurpose: "Create a draft order that cannot authorize an adapter dispatch.", currencyCode: "USD", ownerMemberId: value.commercial.memberId }); const intentId = await createApprovedCommerceIntent(prisma, value.commercial); const draftAdapter = await createCommerceAdapterRequest(prisma, value.commercial.context, randomUUID(), { commerceIntentId: intentId, expectedVersion: 3, adapterType: "ERP", operationType: "order.preview", requestSchema: {} }); const before = await kernel(value.commercial.organizationId);
    await expect(createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: draftOrder.id, adapterRequestId: value.adapterRequestId, dispatchKey: "dispatch.draft", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: {}, ownerMemberId: value.commercial.memberId })).rejects.toMatchObject({ code: "COMMERCE_DISPATCH_ORDER_NOT_COMMITTED" });
    await expect(createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: value.orderId, adapterRequestId: draftAdapter.id, dispatchKey: "dispatch.adapter", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: {}, ownerMemberId: value.commercial.memberId })).rejects.toMatchObject({ code: "COMMERCE_DISPATCH_ADAPTER_NOT_COMPLETED" });
    await expect(createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: "dispatch.network", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { url: "https://example.invalid" }, ownerMemberId: value.commercial.memberId })).rejects.toThrow(/forbidden/u); expect(await kernel(value.commercial.organizationId)).toEqual(before);
  }, 60_000);

  it("adds one canonical Line, blocks the same Order Line in two open Dispatches and requires a Line for READY", async () => {
    const value = await fixture("cw004fdline"); const second = await createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: "dispatch.second", operationKey: "order.upsert", targetKey: "erp.secondary", dispatchParameters: {}, ownerMemberId: value.commercial.memberId }); await expect(markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: 1 })).rejects.toMatchObject({ code: "COMMERCE_DISPATCH_NO_ACTIVE_LINES" }); const lineId = await addDispatchLine(value); const line = await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: lineId } }); expect(line).toMatchObject({ orderLineId: value.orderLineId, status: "ACTIVE", rowVersion: 1, adapterRequestId: value.adapterRequestId }); await expect(addCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { dispatchId: second.id, expectedVersion: 1, orderLineId: value.orderLineId })).rejects.toMatchObject({ code: "COMMERCE_DISPATCH_CONFLICT" }); await expect(markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion })).resolves.toMatchObject({ status: "READY" });
  }, 60_000);

  it("splits one Order by Adapter Request and rejects a mismatched Line and Reservation relationship", async () => {
    const commercial = await createCommercialTestFixture(prisma, countryId, "cw004fdmulti");
    const first = await createApprovedPriceAndActiveCapacityForAdapter(prisma, commercial);
    const second = await createApprovedPriceAndActiveCapacityForAdapter(prisma, commercial);
    const party = await prisma.party.create({ data: { organizationId: commercial.organizationId, code: `DISPATCH_${randomUUID().replaceAll("-", "").toUpperCase()}`, type: "LEGAL_ENTITY", name: "Synthetic multi-adapter customer" } });
    const order = await createCommerceOrder(prisma, commercial.context, randomUUID(), { customerPartyId: party.id, customerReference: "DISPATCH-MULTI", orderPurpose: "Prove that one committed Order is split across governed Adapter Dispatches.", currencyCode: "USD", ownerMemberId: commercial.memberId });
    const firstLine = await addCommerceOrderLine(prisma, commercial.context, randomUUID(), { orderId: order.id, expectedVersion: 1, priceDefinitionId: first.priceDefinitionId, capacityPlanId: first.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" });
    const secondLine = await addCommerceOrderLine(prisma, commercial.context, randomUUID(), { orderId: order.id, expectedVersion: firstLine.aggregateVersion, priceDefinitionId: second.priceDefinitionId, capacityPlanId: second.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" });
    let state = await markCommerceOrderReady(prisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: secondLine.aggregateVersion });
    state = await submitCommerceOrder(prisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: state.aggregateVersion });
    await commitCommerceOrder(prisma, commercial.context, randomUUID(), { id: order.id, expectedVersion: state.aggregateVersion, reason: "Commit the governed multi-adapter Order fixture." });
    const dispatch = await createCommerceAdapterDispatch(prisma, commercial.context, randomUUID(), { orderId: order.id, adapterRequestId: first.adapterRequestId, dispatchKey: "dispatch.multi.first", operationKey: "order.upsert", targetKey: "erp.first", dispatchParameters: {}, ownerMemberId: commercial.memberId });
    const added = await addCommerceAdapterDispatchLine(prisma, commercial.context, randomUUID(), { dispatchId: dispatch.id, expectedVersion: dispatch.aggregateVersion, orderLineId: firstLine.lineId! });
    await expect(addCommerceAdapterDispatchLine(prisma, commercial.context, randomUUID(), { dispatchId: dispatch.id, expectedVersion: added.aggregateVersion, orderLineId: secondLine.lineId! })).rejects.toMatchObject({ code: "COMMERCE_DISPATCH_LINE_SOURCE_INVALID" });
    const storedLine = await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: added.lineId! } });
    const wrongReservation = await prisma.commerceCapacityReservation.findFirstOrThrow({ where: { organizationId: commercial.organizationId, orderLineId: secondLine.lineId! } });
    await expect(prisma.commerceAdapterDispatchLine.create({ data: { organizationId: commercial.organizationId, dispatchId: dispatch.id, orderLineId: storedLine.orderLineId, reservationId: wrongReservation.id, lineNo: storedLine.lineNo, orderLineVersion: storedLine.orderLineVersion, orderLineStatus: storedLine.orderLineStatus, orderLineSourceSnapshotHash: storedLine.orderLineSourceSnapshotHash, orderLineContentHash: storedLine.orderLineContentHash, reservationVersion: wrongReservation.rowVersion, reservationStatus: wrongReservation.status, reservationHash: wrongReservation.reservationHash, adapterRequestId: first.adapterRequestId, dispatchLineHash: "0".repeat(64) } })).rejects.toThrow(/CW004FD_LINE_SOURCE_INVALID/u);
  }, 120_000);

  it("updates DRAFT content idempotently and rejects direct initial-state or revision bypasses", async () => {
    const value = await fixture("cw004fdupdate"); const key = randomUUID(); const first = await updateCommerceAdapterDispatch(prisma, value.commercial.context, key, { id: value.dispatchId, expectedVersion: 1, dispatchKey: " dispatch.updated ", dispatchParameters: { locale: "en-US", businessMode: "synthetic" } }); const replay = await updateCommerceAdapterDispatch(prisma, value.commercial.context, key, { id: value.dispatchId, expectedVersion: 1, dispatchKey: "dispatch.updated", dispatchParameters: { businessMode: "synthetic", locale: "en-US" } }); expect(replay).toEqual(first);
    const stored = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } }); await expect(prisma.$transaction((tx) => tx.$executeRaw`UPDATE commerce_adapter_dispatch SET row_version=row_version+1, updated_at=clock_timestamp() WHERE id=${stored.id}::uuid`)).rejects.toThrow(/CW004FD_DISPATCH_REVISION_INVALID/u);
    await expect(withTenantTransaction(prisma, value.commercial.context, (tx) => tx.commerceAdapterDispatch.create({ data: { ...stored, dispatchParameters: stored.dispatchParameters as Prisma.InputJsonValue, id: randomUUID(), status: "READY", rowVersion: 1 } }))).rejects.toThrow(/CW004FD_DISPATCH_INITIAL_STATE_INVALID/u);
  }, 60_000);

  it("runs review and Queue atomically, creates exactly one immutable QUEUED Ticket, and replays without duplication", async () => {
    const value = await fixture("cw004fdqueue"); await approveDispatch(value); const key = randomUUID(); const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("D1 network boundary violated")); try { const first = await queueCommerceAdapterDispatch(prisma, value.commercial.context, key, { id: value.dispatchId, expectedVersion: value.dispatchVersion }); const replay = await queueCommerceAdapterDispatch(prisma, value.commercial.context, key, { id: value.dispatchId, expectedVersion: value.dispatchVersion }); expect(replay).toEqual(first); expect(fetchSpy).not.toHaveBeenCalled(); expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: value.dispatchId } })).toBe(1); const ticket = await prisma.commerceExecutionTicket.findFirstOrThrow({ where: { dispatchId: value.dispatchId } }); const dispatch = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } }); expect(dispatch).toMatchObject({ status: "QUEUED", rowVersion: value.dispatchVersion + 1 }); expect(ticket).toMatchObject({ status: "QUEUED", rowVersion: 1, dispatchVersion: dispatch.rowVersion, dispatchContentHash: dispatch.dispatchContentHash, dispatchManifestHash: dispatch.dispatchManifestHash }); } finally { fetchSpy.mockRestore(); }
  }, 60_000);

  it("rolls back a failed Queue command without a Ticket or Kernel residue", async () => {
    const value = await fixture("cw004fdqueuefail");
    await approveDispatch(value);
    const before = await kernel(value.commercial.organizationId);
    await expect(queueCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion - 1 })).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: value.dispatchId } })).toBe(0);
    expect(await kernel(value.commercial.organizationId)).toEqual(before);
  }, 60_000);

  it("cancels a QUEUED Dispatch and its Ticket in the same Kernel transaction", async () => {
    const value = await fixture("cw004fdcancel"); const ticketId = await queueDispatch(value); const before = await kernel(value.commercial.organizationId); const cancelled = await cancelCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "Cancel the unexecuted internal queue authorization." }); expect(cancelled).toMatchObject({ status: "CANCELLED", ticketId, ticketVersion: 2 }); expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ticketId } })).toMatchObject({ status: "CANCELLED", rowVersion: 2 }); expect((await kernel(value.commercial.organizationId)).map((count, index) => count - before[index]!)).toEqual([2, 2, 2, 1]);
  }, 60_000);

  it("blocks Order cancellation while a Dispatch is open and permits it after Dispatch rejection", async () => {
    const value = await fixture("cw004fdorderguard"); const order = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: value.orderId } }); await expect(cancelCommerceOrder(prisma, value.commercial.context, randomUUID(), { id: value.orderId, expectedVersion: order.rowVersion, reason: "This cancellation must be blocked by the open Dispatch." })).rejects.toMatchObject({ code: "COMMERCE_ORDER_HAS_OPEN_DISPATCH" }); await addDispatchLine(value); let state = await markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }); state = await submitCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: state.aggregateVersion }); await rejectCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: state.aggregateVersion, reason: "Reject the authorization so Order cancellation becomes legal." }); await expect(cancelCommerceOrder(prisma, value.commercial.context, randomUUID(), { id: value.orderId, expectedVersion: order.rowVersion, reason: "Cancel after all Dispatches reached a terminal state." })).resolves.toMatchObject({ status: "CANCELLED" });
  }, 60_000);

  it("allows the same dispatchKey and Order Line to be reused after a REJECTED Dispatch", async () => {
    const value = await fixture("cw004fdrejectreuse");
    const firstBeforeReview = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } });
    const firstLineId = await addDispatchLine(value);
    let state = await markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion });
    state = await submitCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: state.aggregateVersion });
    const rejected = await rejectCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: state.aggregateVersion, reason: "Reject the first authorization before re-dispatching the same Order Line." });
    expect(rejected.status).toBe("REJECTED");
    expect(await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } })).toMatchObject({ status: "REJECTED", dispatchKey: firstBeforeReview.dispatchKey });
    expect(await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: firstLineId } })).toMatchObject({ status: "ACTIVE", orderLineId: value.orderLineId });

    const before = await kernel(value.commercial.organizationId);
    const second = await createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: firstBeforeReview.dispatchKey, operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { businessMode: "synthetic", mappingProfileKey: "order.v1" }, ownerMemberId: value.commercial.memberId });
    const secondLine = await addCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { dispatchId: second.id, expectedVersion: second.aggregateVersion, orderLineId: value.orderLineId });
    expect(second.id).not.toBe(value.dispatchId);
    expect(secondLine.lineId).not.toBe(firstLineId);
    expect(second).toMatchObject({ status: "DRAFT", aggregateVersion: 1 });
    expect(secondLine).toMatchObject({ status: "ACTIVE", aggregateVersion: 2, lineVersion: 1 });
    expect((await kernel(value.commercial.organizationId)).map((count, index) => count - before[index]!)).toEqual([3, 3, 3, 2]);

    const dispatches = await prisma.commerceAdapterDispatch.findMany({ where: { organizationId: value.commercial.organizationId, id: { in: [value.dispatchId, second.id] } } });
    const dispatchById = new Map(dispatches.map((dispatch) => [dispatch.id, dispatch]));
    expect(dispatchById.get(value.dispatchId)).toMatchObject({ status: "REJECTED", dispatchKey: firstBeforeReview.dispatchKey });
    expect(dispatchById.get(second.id)).toMatchObject({ status: "DRAFT", dispatchKey: firstBeforeReview.dispatchKey });
    expect(await prisma.commerceAdapterDispatch.count({ where: { organizationId: value.commercial.organizationId, orderId: value.orderId, status: { in: ["DRAFT", "READY", "PENDING_REVIEW", "APPROVED", "QUEUED"] } } })).toBe(1);

    const history = await prisma.commerceAdapterDispatchLine.findMany({ where: { organizationId: value.commercial.organizationId, orderLineId: value.orderLineId }, include: { dispatch: true } });
    expect(history).toHaveLength(2);
    expect(history.find((line) => line.dispatchId === value.dispatchId)).toMatchObject({ id: firstLineId, status: "ACTIVE", dispatch: { status: "REJECTED", dispatchKey: firstBeforeReview.dispatchKey } });
    expect(history.find((line) => line.dispatchId === second.id)).toMatchObject({ id: secondLine.lineId, status: "ACTIVE", dispatch: { status: "DRAFT", dispatchKey: firstBeforeReview.dispatchKey } });
  }, 120_000);

  it("allows the same dispatchKey and Order Line to be reused after a CANCELLED queued Dispatch", async () => {
    const value = await fixture("cw004fdcancelreuse");
    const firstBeforeQueue = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } });
    const ticketId = await queueDispatch(value);
    const queuedLine = await prisma.commerceAdapterDispatchLine.findFirstOrThrow({ where: { organizationId: value.commercial.organizationId, dispatchId: value.dispatchId, orderLineId: value.orderLineId } });
    const cancelled = await cancelCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "Cancel the first queued authorization before re-dispatching its Order Line." });
    expect(cancelled).toMatchObject({ status: "CANCELLED", ticketId, ticketVersion: 2 });
    const firstAfterCancel = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } });
    const ticketAfterCancel = await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ticketId } });
    expect(firstAfterCancel).toMatchObject({ status: "CANCELLED", dispatchKey: firstBeforeQueue.dispatchKey });
    expect(ticketAfterCancel).toMatchObject({ status: "CANCELLED", rowVersion: 2, dispatchId: value.dispatchId });

    const second = await createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: firstBeforeQueue.dispatchKey, operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: { businessMode: "synthetic", mappingProfileKey: "order.v1" }, ownerMemberId: value.commercial.memberId });
    const secondLine = await addCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { dispatchId: second.id, expectedVersion: second.aggregateVersion, orderLineId: value.orderLineId });
    expect(second.id).not.toBe(value.dispatchId);
    expect(secondLine.lineId).not.toBe(queuedLine.id);
    expect(second).toMatchObject({ status: "DRAFT", aggregateVersion: 1 });
    expect(secondLine).toMatchObject({ status: "ACTIVE", aggregateVersion: 2, lineVersion: 1 });

    const dispatches = await prisma.commerceAdapterDispatch.findMany({ where: { organizationId: value.commercial.organizationId, id: { in: [value.dispatchId, second.id] } } });
    const dispatchById = new Map(dispatches.map((dispatch) => [dispatch.id, dispatch]));
    expect(dispatchById.get(value.dispatchId)).toMatchObject({ status: "CANCELLED", dispatchKey: firstBeforeQueue.dispatchKey });
    expect(dispatchById.get(second.id)).toMatchObject({ status: "DRAFT", dispatchKey: firstBeforeQueue.dispatchKey });
    expect(await prisma.commerceAdapterDispatch.count({ where: { organizationId: value.commercial.organizationId, orderId: value.orderId, status: { in: ["DRAFT", "READY", "PENDING_REVIEW", "APPROVED", "QUEUED"] } } })).toBe(1);

    const history = await prisma.commerceAdapterDispatchLine.findMany({ where: { organizationId: value.commercial.organizationId, orderLineId: value.orderLineId }, include: { dispatch: true } });
    expect(history).toHaveLength(2);
    expect(history.find((line) => line.dispatchId === value.dispatchId)).toMatchObject({ id: queuedLine.id, status: "ACTIVE", dispatch: { status: "CANCELLED", dispatchKey: firstBeforeQueue.dispatchKey } });
    expect(history.find((line) => line.dispatchId === second.id)).toMatchObject({ id: secondLine.lineId, status: "ACTIVE", dispatch: { status: "DRAFT", dispatchKey: firstBeforeQueue.dispatchKey } });
    expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: value.dispatchId } })).toBe(1);
    expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: second.id } })).toBe(0);
    expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: { in: [value.dispatchId, second.id] } } })).toBe(1);
    expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ticketId } })).toEqual(ticketAfterCancel);
    expect(await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: queuedLine.id } })).toEqual(queuedLine);
  }, 120_000);

  it("serializes Order cancellation against Dispatch create, READY and Queue without an invalid mixed state", async () => {
    const createValue = await fixture("cw004fdconcreate", false);
    const createOrder = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: createValue.orderId } });
    const createOutcomes = await Promise.allSettled([
      createCommerceAdapterDispatch(prisma, createValue.commercial.context, randomUUID(), { orderId: createValue.orderId, adapterRequestId: createValue.adapterRequestId, dispatchKey: "dispatch.cancel.create", operationKey: "order.upsert", targetKey: "erp.primary", dispatchParameters: {}, ownerMemberId: createValue.commercial.memberId }),
      cancelCommerceOrder(prisma, createValue.commercial.context, randomUUID(), { id: createValue.orderId, expectedVersion: createOrder.rowVersion, reason: "Race cancellation against Dispatch creation." })
    ]);
    expect(createOutcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const createOrderAfter = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: createValue.orderId } });
    const createdDispatch = await prisma.commerceAdapterDispatch.findFirst({ where: { organizationId: createValue.commercial.organizationId, orderId: createValue.orderId } });
    expect(createOrderAfter.status === "CANCELLED" ? createdDispatch === null : createdDispatch?.status === "DRAFT").toBe(true);

    const readyValue = await fixture("cw004fdconready");
    await addDispatchLine(readyValue);
    const readyOrder = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: readyValue.orderId } });
    const readyOutcomes = await Promise.allSettled([
      markCommerceAdapterDispatchReady(prisma, readyValue.commercial.context, randomUUID(), { id: readyValue.dispatchId, expectedVersion: readyValue.dispatchVersion }),
      cancelCommerceOrder(prisma, readyValue.commercial.context, randomUUID(), { id: readyValue.orderId, expectedVersion: readyOrder.rowVersion, reason: "Race cancellation against Dispatch READY." })
    ]);
    expect(readyOutcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    const readyOrderAfter = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: readyValue.orderId } });
    const readyDispatchAfter = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: readyValue.dispatchId } });
    expect(readyOrderAfter.status === "CANCELLED" ? readyDispatchAfter.status === "DRAFT" : readyDispatchAfter.status === "READY").toBe(true);

    const queueValue = await fixture("cw004fdconorderqueue");
    await approveDispatch(queueValue);
    const queueOrder = await prisma.commerceOrder.findUniqueOrThrow({ where: { id: queueValue.orderId } });
    const queueOutcomes = await Promise.allSettled([
      queueCommerceAdapterDispatch(prisma, queueValue.commercial.context, randomUUID(), { id: queueValue.dispatchId, expectedVersion: queueValue.dispatchVersion }),
      cancelCommerceOrder(prisma, queueValue.commercial.context, randomUUID(), { id: queueValue.orderId, expectedVersion: queueOrder.rowVersion, reason: "Race cancellation against Dispatch Queue." })
    ]);
    expect(queueOutcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(await prisma.commerceOrder.findUniqueOrThrow({ where: { id: queueValue.orderId } })).toMatchObject({ status: "COMMITTED" });
    expect(await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: queueValue.dispatchId } })).toMatchObject({ status: "QUEUED" });
    expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: queueValue.dispatchId } })).toBe(1);
  }, 180_000);

  it("serializes two Dispatches adding the same Order Line with one success and no failed Kernel residue", async () => {
    const value = await fixture("cw004fdconline"); const second = await createCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { orderId: value.orderId, adapterRequestId: value.adapterRequestId, dispatchKey: "dispatch.concurrent", operationKey: "order.upsert", targetKey: "erp.secondary", dispatchParameters: {}, ownerMemberId: value.commercial.memberId }); const before = await kernel(value.commercial.organizationId); const outcomes = await Promise.allSettled([addCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { dispatchId: value.dispatchId, expectedVersion: 1, orderLineId: value.orderLineId }), addCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { dispatchId: second.id, expectedVersion: 1, orderLineId: value.orderLineId })]); expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect(outcomes.filter(({ status }) => status === "rejected")).toHaveLength(1); expect(await prisma.commerceAdapterDispatchLine.count({ where: { organizationId: value.commercial.organizationId, orderLineId: value.orderLineId, status: "ACTIVE" } })).toBe(1); const after = await kernel(value.commercial.organizationId); expect(after[3]! - before[3]!).toBe(1);
  }, 60_000);

  it("serializes concurrent READY, APPROVE, QUEUE and CANCEL commands with one winner and one Ticket", async () => {
    const value = await fixture("cw004fdcontrans"); await addDispatchLine(value); let before = await kernel(value.commercial.organizationId); let outcomes = await Promise.allSettled([markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }), markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion })]); expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect((await kernel(value.commercial.organizationId))[3]! - before[3]!).toBe(1); value.dispatchVersion++;
    const state = await submitCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }); value.dispatchVersion = state.aggregateVersion; before = await kernel(value.commercial.organizationId); outcomes = await Promise.allSettled([approveCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "First concurrent approval." }), approveCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "Second concurrent approval." })]); expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect((await kernel(value.commercial.organizationId))[3]! - before[3]!).toBe(1); value.dispatchVersion++;
    before = await kernel(value.commercial.organizationId); outcomes = await Promise.allSettled([queueCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }), queueCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion })]); expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect(await prisma.commerceExecutionTicket.count({ where: { dispatchId: value.dispatchId } })).toBe(1); expect((await kernel(value.commercial.organizationId))[3]! - before[3]!).toBe(1); value.dispatchVersion++;
    outcomes = await Promise.allSettled([cancelCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "First concurrent cancellation." }), cancelCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "Second concurrent cancellation." })]); expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect(await prisma.commerceExecutionTicket.findFirstOrThrow({ where: { dispatchId: value.dispatchId } })).toMatchObject({ status: "CANCELLED", rowVersion: 2 });
  }, 60_000);

  it("serializes Queue against Cancel into QUEUED or CANCELLED with exactly one matching Ticket", async () => {
    const value = await fixture("cw004fdqueuecancel");
    await approveDispatch(value);
    const outcomes = await Promise.allSettled([
      queueCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion }),
      cancelCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion + 1, reason: "Cancel only if Queue wins the serialization race." })
    ]);
    expect(outcomes.filter(({ status }) => status === "fulfilled").length).toBeGreaterThanOrEqual(1);
    const dispatch = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } });
    const tickets = await prisma.commerceExecutionTicket.findMany({ where: { dispatchId: value.dispatchId } });
    expect(["QUEUED", "CANCELLED"]).toContain(dispatch.status);
    expect(tickets).toHaveLength(1);
    expect(tickets[0]!.status).toBe(dispatch.status);
  }, 60_000);

  it("serializes Dispatch Line removal against READY without an invalid Manifest", async () => {
    const value = await fixture("cw004fdremready"); const lineId = await addDispatchLine(value); const before = await kernel(value.commercial.organizationId); const outcomes = await Promise.allSettled([removeCommerceAdapterDispatchLine(prisma, value.commercial.context, randomUUID(), { lineId, expectedVersion: value.dispatchVersion, lineExpectedVersion: 1 }), markCommerceAdapterDispatchReady(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion })]); expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1); expect(outcomes.filter(({ status }) => status === "rejected")).toHaveLength(1); const dispatch = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: value.dispatchId } }); const line = await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: lineId } }); if (dispatch.status === "READY") expect(line.status).toBe("ACTIVE"); else { expect(dispatch.status).toBe("DRAFT"); expect(line.status).toBe("REMOVED"); } expect((await kernel(value.commercial.organizationId))[3]! - before[3]!).toBe(1);
  }, 60_000);

  it("rejects direct Line and Ticket initial-state bypasses", async () => {
    const lineValue = await fixture("cw004fdinitialline");
    const lineId = await addDispatchLine(lineValue);
    const line = await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: lineId } });
    await expect(prisma.commerceAdapterDispatchLine.create({ data: { organizationId: line.organizationId, dispatchId: line.dispatchId, orderLineId: line.orderLineId, reservationId: line.reservationId, lineNo: line.lineNo, orderLineVersion: line.orderLineVersion, orderLineStatus: line.orderLineStatus, orderLineSourceSnapshotHash: line.orderLineSourceSnapshotHash, orderLineContentHash: line.orderLineContentHash, reservationVersion: line.reservationVersion, reservationStatus: line.reservationStatus, reservationHash: line.reservationHash, adapterRequestId: line.adapterRequestId, dispatchLineHash: line.dispatchLineHash, status: "REMOVED", removedAt: new Date() } })).rejects.toThrow(/CW004FD_LINE_INITIAL_STATE_INVALID/u);

    const ticketValue = await fixture("cw004fdinitialticket");
    await approveDispatch(ticketValue);
    const dispatch = await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: ticketValue.dispatchId } });
    await expect(prisma.commerceExecutionTicket.create({ data: { organizationId: dispatch.organizationId, dispatchId: dispatch.id, ticketKey: `direct-${randomUUID()}`, status: "CANCELLED", rowVersion: 1, dispatchVersion: dispatch.rowVersion, dispatchContentHash: dispatch.dispatchContentHash, dispatchManifestHash: dispatch.dispatchManifestHash, ticketHash: "0".repeat(64), queuedAt: new Date(), cancelledAt: new Date(), cancellationReason: "Direct Ticket creation is forbidden." } })).rejects.toThrow(/CW004FD_TICKET_INITIAL_STATE_INVALID/u);
  }, 120_000);

  it("requires deferred Line, parent Dispatch and Ticket revisions for otherwise valid direct mutations", async () => {
    const lineValue = await fixture("cw004fdlinerevision");
    const lineId = await addDispatchLine(lineValue);
    const removedAt = new Date("2026-08-06T06:00:00.000Z");
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE commerce_adapter_dispatch_line AS line
        SET status='REMOVED', removed_at=${removedAt}, row_version=line.row_version+1, updated_at=${removedAt},
            dispatch_line_hash=cw004fa_jsonb_hash(
              jsonb_set(
                jsonb_set(cw004fd_dispatch_line_content(line), '{status}', '"REMOVED"'::jsonb),
                '{removedAt}', to_jsonb(cw004fb_timestamp_text(${removedAt}::timestamptz))
              )
            )
        WHERE line.id=${lineId}::uuid
      `;
      await tx.$executeRaw`
        UPDATE commerce_adapter_dispatch AS dispatch
        SET row_version=dispatch.row_version+1, updated_at=${removedAt},
            dispatch_manifest_hash=cw004fd_dispatch_manifest_hash(dispatch),
            dispatch_content_hash=cw004fa_jsonb_hash(
              jsonb_set(
                cw004fd_dispatch_content(dispatch),
                '{dispatchManifestHash}', to_jsonb(cw004fd_dispatch_manifest_hash(dispatch))
              )
            )
        WHERE dispatch.id=${lineValue.dispatchId}::uuid
      `;
    })).rejects.toThrow(/CW004FD_(LINE|DISPATCH).*REVISION_INVALID/u);
    expect(await prisma.commerceAdapterDispatchLine.findUniqueOrThrow({ where: { id: lineId } })).toMatchObject({ status: "ACTIVE", rowVersion: 1 });

    const ticketValue = await fixture("cw004fdticketrevision");
    const ticketId = await queueDispatch(ticketValue);
    const cancelledAt = new Date("2026-08-06T07:00:00.000Z");
    const cancellationReason = "Direct cancellation without governed revisions must roll back.";
    await expect(prisma.$transaction(async (tx) => {
      await tx.$executeRaw`
        UPDATE commerce_adapter_dispatch AS dispatch
        SET status='CANCELLED', cancelled_at=${cancelledAt}, cancellation_reason=${cancellationReason},
            row_version=dispatch.row_version+1, updated_at=${cancelledAt},
            dispatch_content_hash=cw004fa_jsonb_hash(
              jsonb_set(
                jsonb_set(
                  jsonb_set(cw004fd_dispatch_content(dispatch), '{status}', '"CANCELLED"'::jsonb),
                  '{cancelledAt}', to_jsonb(cw004fb_timestamp_text(${cancelledAt}::timestamptz))
                ),
                '{cancellationReason}', to_jsonb(${cancellationReason}::text)
              )
            )
        WHERE dispatch.id=${ticketValue.dispatchId}::uuid
      `;
      await tx.$executeRaw`
        UPDATE commerce_execution_ticket AS ticket
        SET status='CANCELLED', cancelled_at=${cancelledAt}, cancellation_reason=${cancellationReason},
            row_version=ticket.row_version+1, updated_at=${cancelledAt},
            ticket_hash=cw004fa_jsonb_hash(
              jsonb_set(
                jsonb_set(
                  jsonb_set(cw004fd_ticket_content(ticket), '{status}', '"CANCELLED"'::jsonb),
                  '{cancelledAt}', to_jsonb(cw004fb_timestamp_text(${cancelledAt}::timestamptz))
                ),
                '{cancellationReason}', to_jsonb(${cancellationReason}::text)
              )
            )
        WHERE ticket.id=${ticketId}::uuid
      `;
    })).rejects.toThrow(/CW004FD_(DISPATCH|TICKET)_REVISION_INVALID/u);
    expect(await prisma.commerceAdapterDispatch.findUniqueOrThrow({ where: { id: ticketValue.dispatchId } })).toMatchObject({ status: "QUEUED" });
    expect(await prisma.commerceExecutionTicket.findUniqueOrThrow({ where: { id: ticketId } })).toMatchObject({ status: "QUEUED", rowVersion: 1 });
  }, 180_000);

  it("emits exact Outbox payload whitelists without parameters, reasons, amounts, parties or reservation ids", async () => {
    const value = await fixture("cw004fdoutbox"); await queueDispatch(value); await cancelCommerceAdapterDispatch(prisma, value.commercial.context, randomUUID(), { id: value.dispatchId, expectedVersion: value.dispatchVersion, reason: "Sensitive cancellation explanation." }); const events = await prisma.outboxEvent.findMany({ where: { organizationId: value.commercial.organizationId, eventType: { startsWith: "commerce.adapter.dispatch" } } }); const ticketEvents = await prisma.outboxEvent.findMany({ where: { organizationId: value.commercial.organizationId, eventType: { startsWith: "commerce.execution.ticket" } } }); const expected: Record<string, string[]> = { "commerce.adapter.dispatch.created.v1": ["adapterRequestId","aggregateVersion","dispatchContentHash","dispatchKey","dispatchManifestHash","id","operationKey","orderId","status","targetKey"], "commerce.adapter.dispatch.updated.v1": ["adapterRequestId","aggregateVersion","dispatchContentHash","dispatchKey","dispatchManifestHash","id","operationKey","orderId","status","targetKey"], "commerce.adapter.dispatch.status.changed.v1": ["adapterRequestId","aggregateVersion","dispatchContentHash","dispatchKey","dispatchManifestHash","id","operationKey","orderId","status","targetKey"], "commerce.adapter.dispatch.line.added.v1": ["aggregateVersion","dispatchId","dispatchLineHash","id","lineNo","orderLineId","status"], "commerce.adapter.dispatch.line.removed.v1": ["aggregateVersion","dispatchId","dispatchLineHash","id","lineNo","orderLineId","status"], "commerce.execution.ticket.queued.v1": ["aggregateVersion","dispatchContentHash","dispatchId","dispatchManifestHash","id","status","ticketHash"], "commerce.execution.ticket.cancelled.v1": ["aggregateVersion","dispatchContentHash","dispatchId","dispatchManifestHash","id","status","ticketHash"], "commerce.execution.ticket-lineage.created.v1": ["aggregateVersion","contentHash","dispatchId","generation","kind","predecessorTicketId","releaseState","retryAuthorizationId","rootTicketId","ticketId"] };
    for (const event of [...events, ...ticketEvents]) expect(Object.keys(event.payload as Record<string, unknown>).sort()).toEqual(expected[event.eventType]); const values = [...events, ...ticketEvents].flatMap(({ payload }) => leafStrings(payload)); for (const secret of ["synthetic", "Sensitive cancellation explanation.", "1250", "3.5", (await prisma.commerceOrder.findUniqueOrThrow({ where: { id: value.orderId } })).customerPartyId, (await prisma.commerceCapacityReservation.findFirstOrThrow({ where: { orderId: value.orderId } })).id]) expect(values).not.toContain(secret);
  }, 60_000);

  it("enforces tenant isolation and composite foreign keys for all three tables", async () => {
    const value = await fixture("cw004fdrlsa"); await queueDispatch(value); const other = await fixture("cw004fdrlsb"); const visible = await prisma.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('app.current_organization_id',${value.commercial.organizationId},true)`; await tx.$executeRawUnsafe("SET LOCAL ROLE omnicommerce_app"); return Promise.all([tx.commerceAdapterDispatch.count(), tx.commerceAdapterDispatchLine.count(), tx.commerceExecutionTicket.count()]); }); expect(visible.every((count) => count > 0)).toBe(true); const hidden = await prisma.$transaction(async (tx) => { await tx.$executeRaw`SELECT set_config('app.current_organization_id',${other.commercial.organizationId},true)`; await tx.$executeRawUnsafe("SET LOCAL ROLE omnicommerce_app"); return tx.commerceAdapterDispatch.findFirst({ where: { id: value.dispatchId } }); }); expect(hidden).toBeNull(); await expect(prisma.commerceAdapterDispatchLine.create({ data: { id: randomUUID(), organizationId: value.commercial.organizationId, dispatchId: value.dispatchId, orderLineId: other.orderLineId, reservationId: randomUUID(), lineNo: 99, orderLineVersion: 1, orderLineStatus: "ACTIVE", orderLineSourceSnapshotHash: "0".repeat(64), orderLineContentHash: "0".repeat(64), reservationVersion: 1, reservationStatus: "ACTIVE", reservationHash: "0".repeat(64), adapterRequestId: value.adapterRequestId, dispatchLineHash: "0".repeat(64) } })).rejects.toThrow();
  }, 120_000);
});
