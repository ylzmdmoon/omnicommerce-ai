import { describe, expect, it, vi } from "vitest";

import { buildBusinessSource, createQueuedExecution } from "./business-flow.js";
import { StagingApiClient } from "./api-client.js";

const ids = {
  party: "00000000-0000-5000-8000-000000000010",
  intent: "00000000-0000-5000-8000-000000000011",
  adapter: "00000000-0000-5000-8000-000000000012",
  catalog: "00000000-0000-5000-8000-000000000013",
  offer: "00000000-0000-5000-8000-000000000014",
  price: "00000000-0000-5000-8000-000000000015",
  capacity: "00000000-0000-5000-8000-000000000016",
  profile: "00000000-0000-5000-8000-000000000017",
  order: "00000000-0000-5000-8000-000000000018",
  orderLine: "00000000-0000-5000-8000-000000000019",
  dispatch: "00000000-0000-5000-8000-000000000020",
  dispatchLine: "00000000-0000-5000-8000-000000000021",
  ticket: "00000000-0000-5000-8000-000000000022"
} as const;

function pathOf(input: string | URL | Request): string {
  return new URL(input instanceof Request ? input.url : input.toString()).pathname;
}

function responseFor(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const path = pathOf(input);
  const headers = init?.headers as Record<string, string>;
  const createMap: Record<string, { id: string; status: number; extra?: object }> = {
    "/api/v1/parties": { id: ids.party, status: 201 },
    "/api/v1/commerce-intents": { id: ids.intent, status: 201 },
    "/api/v1/commerce-adapter-requests": { id: ids.adapter, status: 201 },
    "/api/v1/commerce-catalog-items": { id: ids.catalog, status: 201 },
    "/api/v1/commerce-offers": { id: ids.offer, status: 201 },
    "/api/v1/commerce-price-definitions": { id: ids.price, status: 201 },
    "/api/v1/commerce-capacity-plans": { id: ids.capacity, status: 201 },
    "/api/v1/commerce-execution-profiles": { id: ids.profile, status: 201 },
    "/api/v1/commerce-orders": { id: ids.order, status: 201, extra: { orderId: ids.order, lineId: null } },
    [`/api/v1/commerce-orders/${ids.order}/lines`]: { id: ids.order, status: 201, extra: { orderId: ids.order, lineId: ids.orderLine } },
    "/api/v1/commerce-adapter-dispatches": { id: ids.dispatch, status: 201, extra: { dispatchId: ids.dispatch, ticketId: null } },
    [`/api/v1/commerce-adapter-dispatches/${ids.dispatch}/lines`]: { id: ids.dispatch, status: 201, extra: { dispatchId: ids.dispatch, lineId: ids.dispatchLine, ticketId: null } }
  };
  const created = createMap[path];
  let version = 1;
  const id = created?.id ?? (path.includes("commerce-orders") ? ids.order : ids.dispatch);
  let extra = created?.extra ?? {};
  const status = created?.status ?? 200;
  if (created === undefined) {
    const match = /^"v([0-9]+)"$/u.exec(headers["if-match"] ?? "");
    version = match === null ? 1 : Number(match[1]) + 1;
    if (path.endsWith("/queue")) extra = { dispatchId: ids.dispatch, ticketId: ids.ticket };
  }
  const data = { id, version, ...extra };
  return Promise.resolve(new Response(JSON.stringify({ data, meta: { correlationId: "00000000-0000-5000-8000-000000000099" } }), {
    status,
    headers: { "content-type": "application/json", "cache-control": "no-store", etag: `"v${version}"` }
  }));
}

describe("CW-005A API-first business source orchestration", () => {
  it("uses formal HTTP commands and frozen preconditions through Primary Ticket creation", async () => {
    const fetchImplementation = vi.fn<typeof fetch>(responseFor);
    const api = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), accessToken: "test-access-token", fetchImplementation });
    const source = await buildBusinessSource(api, {
      runId: "orchestration",
      learningId: "00000000-0000-5000-8000-000000000001",
      memberId: "00000000-0000-5000-8000-000000000002",
      partnerHost: "partner.staging.example",
      credentialRef: "cw005a.partner",
      requestTimeoutMs: 3000
    });
    expect(source).toMatchObject({
      partyId: ids.party,
      intentId: ids.intent,
      adapterRequestId: ids.adapter,
      catalogItemId: ids.catalog,
      offerId: ids.offer,
      priceDefinitionId: ids.price,
      capacityPlanId: ids.capacity,
      profileId: ids.profile
    });
    const intentCall = fetchImplementation.mock.calls.find(([input]) => pathOf(input) === "/api/v1/commerce-intents");
    const intentHeaders = intentCall?.[1]?.headers as Record<string, string>;
    expect(intentHeaders["if-match"]).toBe('"v3"');
    expect(typeof intentHeaders["idempotency-key"]).toBe("string");
    const profileCall = fetchImplementation.mock.calls.find(([input]) => pathOf(input) === "/api/v1/commerce-execution-profiles");
    const profileHeaders = profileCall?.[1]?.headers as Record<string, string>;
    expect(profileHeaders["if-none-match"]).toBe("*");
    const rawProfileBody = profileCall?.[1]?.body;
    if (typeof rawProfileBody !== "string") throw new Error("Profile test request body is missing.");
    const profileBody = JSON.parse(rawProfileBody) as Record<string, unknown>;
    expect(profileBody).toMatchObject({ host: "partner.staging.example", path: "/v1/execute", credentialRef: "cw005a.partner" });
    const queued = await createQueuedExecution(api, "orchestration", "success", "00000000-0000-5000-8000-000000000002", source);
    expect(queued).toEqual({ orderId: ids.order, orderLineId: ids.orderLine, dispatchId: ids.dispatch, ticketId: ids.ticket, ticketEtag: '"v1"' });
    const queueCall = fetchImplementation.mock.calls.find(([input]) => pathOf(input).endsWith("/queue"));
    expect(queueCall?.[1]?.headers).toMatchObject({ "if-match": '"v5"' });
    expect(fetchImplementation.mock.calls.every(([, init]) => init?.method === "POST")).toBe(true);
  });
});
