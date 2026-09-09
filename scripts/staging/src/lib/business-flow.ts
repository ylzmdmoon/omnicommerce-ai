import { createHash } from "node:crypto";

import type {
  CommerceAdapterDispatchCommandResponse,
  CommerceCommandResponse,
  CommerceExecutionAttemptCommandResponse,
  CommerceExecutionAttemptResource,
  CommerceExecutionProfileCommandResponse,
  CommerceExecutionTicketResource,
  CommerceExecutionTicketResponse,
  CommerceOrderCommandResponse,
  CommercialCommandResponse,
  PricingCapacityCommandResponse,
  ProductCoreCommandResponse
} from "@omnicommerce/contracts";

import { deterministicUuid, runKey } from "../run-identity.js";
import { responseData, StagingApiClient } from "./api-client.js";
import { PartnerControlClient, type PartnerScenario, type SafePartnerReceipt } from "./partner-client.js";

interface VersionedCommandData { id: string; version: number }

export interface BusinessSource {
  partyId: string;
  intentId: string;
  adapterRequestId: string;
  catalogItemId: string;
  offerId: string;
  priceDefinitionId: string;
  capacityPlanId: string;
  profileId: string;
  targetKey: string;
  operationKey: string;
}

export interface QueuedExecution {
  orderId: string;
  orderLineId: string;
  dispatchId: string;
  ticketId: string;
  ticketEtag: string;
}

export interface ExecutedTicket {
  ticket: CommerceExecutionTicketResource;
  attempt: CommerceExecutionAttemptResource;
  receipts: readonly SafePartnerReceipt[];
}

export interface BuildSourceInput {
  runId: string;
  learningId: string;
  memberId: string;
  partnerHost: string;
  credentialRef: string;
  requestTimeoutMs: number;
}

function requireCommandData<T extends VersionedCommandData>(value: unknown): T {
  if (value === null || typeof value !== "object" || !("data" in value)) throw new Error("Command response does not contain data.");
  const data = (value as { data: T }).data;
  if (typeof data.id !== "string" || !Number.isInteger(data.version)) throw new Error("Command response is missing its resource identity.");
  return data;
}

function key(runId: string, purpose: string): string {
  return deterministicUuid(runId, `api.${purpose}`);
}

export async function buildBusinessSource(
  api: StagingApiClient,
  input: BuildSourceInput
): Promise<BusinessSource> {
  const targetKey = runKey(input.runId, "partner");
  const operationKey = "order.upsert";
  const party = requireCommandData<{ id: string; version: number }>((await api.command<ProductCoreCommandResponse>(
    "/api/v1/parties",
    { code: `CW005A_${createHash("sha256").update(input.runId).digest("hex").slice(0, 24).toUpperCase()}`, type: "LEGAL_ENTITY", name: `CW005A ${input.runId} synthetic customer` },
    { idempotencyKey: key(input.runId, "party.create"), expectedStatus: 201 }
  )).body);
  const intent = requireCommandData<{ id: string; version: number }>((await api.command<CommerceCommandResponse>(
    "/api/v1/commerce-intents",
    {
      sourceLearningId: input.learningId,
      ownerMemberId: input.memberId,
      title: `CW005A ${input.runId} synthetic commerce intent`,
      description: "Run the bounded synthetic Staging E2E through the accepted governed Commerce execution path.",
      intentType: "INTERNAL_PROCESS"
    },
    { idempotencyKey: key(input.runId, "intent.create"), ifMatch: '"v3"', expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-intents/${intent.id}/submit`, {}, { idempotencyKey: key(input.runId, "intent.submit"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-intents/${intent.id}/approve`, { reason: "Human-authorized CW005A staging intent." }, { idempotencyKey: key(input.runId, "intent.approve"), ifMatch: '"v2"' });
  const adapter = requireCommandData<{ id: string; version: number }>((await api.command<CommerceCommandResponse>(
    "/api/v1/commerce-adapter-requests",
    { commerceIntentId: intent.id, adapterType: "OTHER", operationType: "order.upsert", requestSchema: { type: "object", title: "CW005A synthetic manifest boundary" } },
    { idempotencyKey: key(input.runId, "adapter.create"), ifMatch: '"v3"', expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-adapter-requests/${adapter.id}/ready`, {}, { idempotencyKey: key(input.runId, "adapter.ready"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-adapter-requests/${adapter.id}/submit`, {}, { idempotencyKey: key(input.runId, "adapter.submit"), ifMatch: '"v2"' });
  await api.command(`/api/v1/commerce-adapter-requests/${adapter.id}/accept`, { reason: "Human-authorized CW005A staging adapter boundary." }, { idempotencyKey: key(input.runId, "adapter.accept"), ifMatch: '"v3"' });
  await api.command(`/api/v1/commerce-adapter-requests/${adapter.id}/complete`, {}, { idempotencyKey: key(input.runId, "adapter.complete"), ifMatch: '"v4"' });
  const catalog = requireCommandData<{ id: string; version: number }>((await api.command<CommercialCommandResponse>(
    "/api/v1/commerce-catalog-items",
    {
      sourceIntentId: intent.id,
      sourceAdapterRequestId: adapter.id,
      itemType: "SERVICE",
      classificationKey: runKey(input.runId, "catalog"),
      title: `CW005A ${input.runId} synthetic service`,
      description: "A deterministic synthetic catalog item used only to exercise the governed Staging E2E path.",
      specificationSchema: { type: "object" },
      ownerMemberId: input.memberId
    },
    { idempotencyKey: key(input.runId, "catalog.create"), ifMatch: '"v3"', expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-catalog-items/${catalog.id}/submit`, {}, { idempotencyKey: key(input.runId, "catalog.submit"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-catalog-items/${catalog.id}/activate`, { reason: "Human-authorized synthetic staging activation." }, { idempotencyKey: key(input.runId, "catalog.activate"), ifMatch: '"v2"' });
  const offer = requireCommandData<{ id: string; version: number }>((await api.command<CommercialCommandResponse>(
    "/api/v1/commerce-offers",
    {
      catalogItemId: catalog.id,
      offerType: "ONE_TIME",
      fulfillmentModel: "REMOTE_SERVICE",
      title: `CW005A ${input.runId} synthetic offer`,
      summary: "A bounded synthetic offer for deterministic staging execution only.",
      scopeOfSupply: "Provide a synthetic no-customer service definition through the accepted API path.",
      eligibilityCriteria: "Only the dedicated CW005A staging tenant and synthetic records are eligible.",
      serviceLevelTerms: "No commercial service level or customer commitment is created by this staging fixture.",
      customerResponsibilities: "The synthetic customer supplies no real identity, secret, or operational data.",
      providerResponsibilities: "The staging operator preserves all accepted execution and governance safety boundaries.",
      exclusions: "Real customers, payment, fulfillment, production Partners, and automatic retry are excluded.",
      ownerMemberId: input.memberId
    },
    { idempotencyKey: key(input.runId, "offer.create"), ifMatch: '"v3"', expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-offers/${offer.id}/ready`, {}, { idempotencyKey: key(input.runId, "offer.ready"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-offers/${offer.id}/submit`, {}, { idempotencyKey: key(input.runId, "offer.submit"), ifMatch: '"v2"' });
  await api.command(`/api/v1/commerce-offers/${offer.id}/approve`, { reason: "Human-authorized synthetic staging offer." }, { idempotencyKey: key(input.runId, "offer.approve"), ifMatch: '"v3"' });
  const price = requireCommandData<{ id: string; version: number }>((await api.command<PricingCapacityCommandResponse>(
    "/api/v1/commerce-price-definitions",
    {
      offerId: offer.id,
      priceKey: runKey(input.runId, "price"),
      pricingModel: "FIXED",
      currencyCode: "USD",
      amountMinor: "1250",
      billingUnitKey: "unit",
      pricingTerms: { mode: "cw005a.synthetic" },
      validFrom: "2026-01-01T00:00:00.000Z",
      validUntil: "2035-01-01T00:00:00.000Z",
      ownerMemberId: input.memberId
    },
    { idempotencyKey: key(input.runId, "price.create"), ifMatch: '"v4"', expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-price-definitions/${price.id}/ready`, {}, { idempotencyKey: key(input.runId, "price.ready"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-price-definitions/${price.id}/submit`, {}, { idempotencyKey: key(input.runId, "price.submit"), ifMatch: '"v2"' });
  await api.command(`/api/v1/commerce-price-definitions/${price.id}/approve`, { reason: "Human-authorized synthetic staging price." }, { idempotencyKey: key(input.runId, "price.approve"), ifMatch: '"v3"' });
  const capacity = requireCommandData<{ id: string; version: number }>((await api.command<PricingCapacityCommandResponse>(
    "/api/v1/commerce-capacity-plans",
    {
      offerId: offer.id,
      capacityKey: runKey(input.runId, "capacity"),
      capacityModel: "FINITE",
      capacityUnitKey: "unit",
      capacityLimit: "100000",
      windowStart: "2026-01-01T00:00:00.000Z",
      windowEnd: "2035-01-01T00:00:00.000Z",
      capacityTerms: { mode: "cw005a.synthetic" },
      ownerMemberId: input.memberId
    },
    { idempotencyKey: key(input.runId, "capacity.create"), ifMatch: '"v4"', expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-capacity-plans/${capacity.id}/submit`, {}, { idempotencyKey: key(input.runId, "capacity.submit"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-capacity-plans/${capacity.id}/activate`, { reason: "Human-authorized synthetic staging capacity." }, { idempotencyKey: key(input.runId, "capacity.activate"), ifMatch: '"v2"' });
  const profile = requireCommandData<{ id: string; version: number }>((await api.command<CommerceExecutionProfileCommandResponse>(
    "/api/v1/commerce-execution-profiles",
    {
      targetKey,
      operationKey,
      host: input.partnerHost,
      path: "/v1/execute",
      authMode: "BEARER_TOKEN",
      credentialRef: input.credentialRef,
      requestBuilderKey: "commerce.dispatch.manifest.v1",
      responseParserKey: "generic.reference.v1",
      requestTimeoutMs: input.requestTimeoutMs,
      maxRequestBytes: 262_144,
      maxResponseBytes: 1_048_576,
      ownerMemberId: input.memberId
    },
    { idempotencyKey: key(input.runId, "profile.create"), ifNoneMatch: "*", expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-execution-profiles/${profile.id}/ready`, {}, { idempotencyKey: key(input.runId, "profile.ready"), ifMatch: '"v1"' });
  await api.command(`/api/v1/commerce-execution-profiles/${profile.id}/submit`, {}, { idempotencyKey: key(input.runId, "profile.submit"), ifMatch: '"v2"' });
  await api.command(`/api/v1/commerce-execution-profiles/${profile.id}/activate`, { reason: "Human-authorized CW005A deterministic Partner Profile." }, { idempotencyKey: key(input.runId, "profile.activate"), ifMatch: '"v3"' });
  return {
    partyId: party.id,
    intentId: intent.id,
    adapterRequestId: adapter.id,
    catalogItemId: catalog.id,
    offerId: offer.id,
    priceDefinitionId: price.id,
    capacityPlanId: capacity.id,
    profileId: profile.id,
    targetKey,
    operationKey
  };
}

export async function createQueuedExecution(
  api: StagingApiClient,
  runId: string,
  label: string,
  memberId: string,
  source: BusinessSource
): Promise<QueuedExecution> {
  const prefix = `execution.${label}`;
  const order = requireCommandData<CommerceOrderCommandResponse["data"]>((await api.command<CommerceOrderCommandResponse>(
    "/api/v1/commerce-orders",
    {
      customerPartyId: source.partyId,
      customerReference: runKey(runId, `${label}.order`),
      orderPurpose: `Execute the CW005A ${label} deterministic synthetic Staging scenario through accepted APIs.`,
      currencyCode: "USD",
      ownerMemberId: memberId
    },
    { idempotencyKey: key(runId, `${prefix}.order.create`), ifNoneMatch: "*", expectedStatus: 201 }
  )).body);
  const line = requireCommandData<CommerceOrderCommandResponse["data"]>((await api.command<CommerceOrderCommandResponse>(
    `/api/v1/commerce-orders/${order.id}/lines`,
    { priceDefinitionId: source.priceDefinitionId, capacityPlanId: source.capacityPlanId, unitQuantity: "1", capacityQuantity: "1" },
    { idempotencyKey: key(runId, `${prefix}.order.line`), ifMatch: '"v1"', expectedStatus: 201 }
  )).body);
  if (line.lineId === null) throw new Error("Order Line command did not return lineId.");
  await api.command(`/api/v1/commerce-orders/${order.id}/ready`, {}, { idempotencyKey: key(runId, `${prefix}.order.ready`), ifMatch: '"v2"' });
  await api.command(`/api/v1/commerce-orders/${order.id}/submit`, {}, { idempotencyKey: key(runId, `${prefix}.order.submit`), ifMatch: '"v3"' });
  await api.command(`/api/v1/commerce-orders/${order.id}/commit`, { reason: "Human-authorized synthetic staging order commitment." }, { idempotencyKey: key(runId, `${prefix}.order.commit`), ifMatch: '"v4"' });
  const dispatch = requireCommandData<CommerceAdapterDispatchCommandResponse["data"]>((await api.command<CommerceAdapterDispatchCommandResponse>(
    "/api/v1/commerce-adapter-dispatches",
    {
      orderId: order.id,
      adapterRequestId: source.adapterRequestId,
      dispatchKey: runKey(runId, `${label}.dispatch`),
      operationKey: source.operationKey,
      targetKey: source.targetKey,
      dispatchParameters: { mode: "cw005a.synthetic", scenarioIdentity: label },
      ownerMemberId: memberId
    },
    { idempotencyKey: key(runId, `${prefix}.dispatch.create`), ifNoneMatch: "*", expectedStatus: 201 }
  )).body);
  await api.command(`/api/v1/commerce-adapter-dispatches/${dispatch.id}/lines`, { orderLineId: line.lineId }, { idempotencyKey: key(runId, `${prefix}.dispatch.line`), ifMatch: '"v1"', expectedStatus: 201 });
  await api.command(`/api/v1/commerce-adapter-dispatches/${dispatch.id}/ready`, {}, { idempotencyKey: key(runId, `${prefix}.dispatch.ready`), ifMatch: '"v2"' });
  await api.command(`/api/v1/commerce-adapter-dispatches/${dispatch.id}/submit`, {}, { idempotencyKey: key(runId, `${prefix}.dispatch.submit`), ifMatch: '"v3"' });
  await api.command(`/api/v1/commerce-adapter-dispatches/${dispatch.id}/approve`, { reason: "Human-authorized synthetic staging dispatch." }, { idempotencyKey: key(runId, `${prefix}.dispatch.approve`), ifMatch: '"v4"' });
  const queued = requireCommandData<CommerceAdapterDispatchCommandResponse["data"]>((await api.command<CommerceAdapterDispatchCommandResponse>(
    `/api/v1/commerce-adapter-dispatches/${dispatch.id}/queue`, {},
    { idempotencyKey: key(runId, `${prefix}.dispatch.queue`), ifMatch: '"v5"' }
  )).body);
  if (queued.ticketId === null) throw new Error("Dispatch queue command did not return ticketId.");
  return { orderId: order.id, orderLineId: line.lineId, dispatchId: dispatch.id, ticketId: queued.ticketId, ticketEtag: '"v1"' };
}

export async function executeQueuedTicket(
  api: StagingApiClient,
  partner: PartnerControlClient,
  runId: string,
  label: string,
  queued: Pick<QueuedExecution, "ticketId" | "ticketEtag">,
  scenario: PartnerScenario,
  expected: { ticketStatus: CommerceExecutionTicketResource["status"]; attemptStatus: CommerceExecutionAttemptResource["status"]; resultCode: string },
  options: { replay: "SAME_KEY" | "DIFFERENT_KEY" | "NONE"; timeoutMs?: number } = { replay: "NONE" }
): Promise<ExecutedTicket> {
  await partner.assign(queued.ticketId, scenario, options.timeoutMs);
  const executeKey = key(runId, `execution.${label}.execute`);
  const first = await api.command<CommerceExecutionAttemptCommandResponse>(
    `/api/v1/commerce-execution-tickets/${queued.ticketId}/execute-once`, {},
    { idempotencyKey: executeKey, ifMatch: queued.ticketEtag }
  );
  const firstAttempt = responseData<CommerceExecutionAttemptResource>(first);
  if (options.replay !== "NONE") {
    const replayKey = options.replay === "SAME_KEY" ? executeKey : key(runId, `execution.${label}.execute.terminal-replay`);
    const replay = await api.command<CommerceExecutionAttemptCommandResponse>(
      `/api/v1/commerce-execution-tickets/${queued.ticketId}/execute-once`, {},
      { idempotencyKey: replayKey, ifMatch: queued.ticketEtag }
    );
    const replayAttempt = responseData<CommerceExecutionAttemptResource>(replay);
    if (replayAttempt.id !== firstAttempt.id || replayAttempt.version !== firstAttempt.version) {
      throw new Error("execute-once replay changed the permanent Attempt identity or version.");
    }
  }
  const ticketResult = await api.get<CommerceExecutionTicketResponse>(`/api/v1/commerce-execution-tickets/${queued.ticketId}`);
  const ticket = responseData<CommerceExecutionTicketResource>(ticketResult);
  const attemptResult = await api.get<CommerceExecutionAttemptCommandResponse>(`/api/v1/commerce-execution-tickets/${queued.ticketId}/attempt`);
  const attempt = responseData<CommerceExecutionAttemptResource>(attemptResult);
  const receipts = await partner.receipts(queued.ticketId);
  if (ticket.status !== expected.ticketStatus || attempt.status !== expected.attemptStatus || attempt.resultCode !== expected.resultCode) {
    throw new Error(`Execution ${label} ended in an unexpected state.`);
  }
  if (attempt.networkStartedAt === null || attempt.requestBodyHash === null || attempt.requestBytes === null) {
    throw new Error(`Execution ${label} did not cross the accepted network boundary as expected.`);
  }
  if (receipts.length !== 1 || receipts[0]?.executionKey !== queued.ticketId) {
    throw new Error(`Execution ${label} did not produce exactly one matching safe Partner receipt.`);
  }
  return { ticket, attempt, receipts };
}
