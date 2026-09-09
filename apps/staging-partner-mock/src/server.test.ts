import { createHash, randomUUID } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { PartnerMockConfig } from "./config.js";
import { canonicalEmptyPartnerState, openDurableScenarioStore } from "./durable-state.js";
import { ScenarioStore } from "./scenario-store.js";
import { createPartnerMockServer } from "./server.js";

const executionBearer = "execution-test-bearer-value-with-at-least-32-chars";
const adminBearer = "admin-test-bearer-value-with-at-least-32-characters";
const config: PartnerMockConfig = {
  host: "127.0.0.1",
  port: 1,
  executionBearer,
  adminBearer,
  defaultAmbiguousTimeoutMs: 150,
  maxRequestBytes: 1_048_576,
  statePath: "/tmp/cw005a-partner-test-state.json",
  canonicalBootstrap: null
};

function manifest(executionKey: string): object {
  return {
    executionKey,
    dispatch: {
      id: randomUUID(),
      version: 1,
      contentHash: "a".repeat(64),
      manifestHash: "b".repeat(64),
      dispatchKey: "cw005a.test.dispatch",
      operationKey: "order.upsert",
      targetKey: "cw005a.test.partner",
      orderId: randomUUID(),
      adapterRequestId: randomUUID()
    },
    lines: [{ id: randomUUID(), lineNo: 1, orderLineId: randomUUID(), dispatchLineHash: "c".repeat(64) }]
  };
}

describe("CW-005A deterministic Partner Mock", () => {
  let baseUrl: string;
  let harness: ReturnType<typeof createPartnerMockServer>;

  beforeEach(async () => {
    harness = createPartnerMockServer(config, new ScenarioStore());
    await new Promise<void>((resolve, reject) => {
      harness.server.once("error", reject);
      harness.server.listen(0, "127.0.0.1", resolve);
    });
    const address = harness.server.address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${address.port}`;
  });

  afterEach(async () => {
    if (!harness.server.listening) return;
    await new Promise<void>((resolve, reject) => {
      harness.server.close((error) => error === undefined ? resolve() : reject(error));
      harness.server.closeAllConnections();
    });
  });

  async function assign(executionKey: string, scenario: string, timeoutMs?: number): Promise<Response> {
    const response = await fetch(`${baseUrl}/__control/scenarios`, {
      method: "POST",
      headers: { authorization: `Bearer ${adminBearer}`, "content-type": "application/json" },
      body: JSON.stringify({ executionKey, scenario, ...(timeoutMs === undefined ? {} : { timeoutMs }) })
    });
    await response.arrayBuffer();
    return response;
  }

  async function scenario(executionKey: string, bearer = adminBearer): Promise<Response> {
    const url = new URL("/__control/scenarios", baseUrl);
    url.searchParams.set("executionKey", executionKey);
    return fetch(url, { headers: { authorization: `Bearer ${bearer}` } });
  }

  async function execute(executionKey: string, bearer = executionBearer): Promise<Response> {
    return fetch(`${baseUrl}/v1/execute`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${bearer}`,
        "content-type": "application/json",
        "idempotency-key": executionKey
      },
      body: JSON.stringify(manifest(executionKey))
    });
  }

  it("requires separate execution and admin bearer credentials", async () => {
    const executionKey = randomUUID();
    const unauthenticated = await fetch(`${baseUrl}/__control/receipts`);
    expect(unauthenticated.status).toBe(401);
    await unauthenticated.arrayBuffer();
    expect((await assign(executionKey, "SUCCESS")).status).toBe(200);
    const wrongBearer = await execute(executionKey, adminBearer);
    expect(wrongBearer.status).toBe(401);
    await wrongBearer.arrayBuffer();
    const successful = await execute(executionKey);
    expect(successful.status).toBe(200);
    await successful.arrayBuffer();
  });

  it("reads UNASSIGNED and assigned scenarios without mutating assignments or receipts", async () => {
    const executionKey = randomUUID();
    const otherExecutionKey = randomUUID();

    const unassigned = await scenario(executionKey);
    expect(unassigned.status).toBe(200);
    expect(await unassigned.json()).toEqual({
      data: { executionKey, assigned: false, scenario: null }
    });
    expect(harness.store.assignmentFor(executionKey)).toBeNull();
    expect(harness.store.receiptsFor()).toEqual([]);

    expect((await assign(executionKey, "SUCCESS")).status).toBe(200);
    expect((await assign(otherExecutionKey, "CLIENT_ERROR")).status).toBe(200);
    const success = await scenario(executionKey);
    const failure = await scenario(otherExecutionKey);
    expect(await success.json()).toEqual({
      data: { executionKey, assigned: true, scenario: "SUCCESS" }
    });
    expect(await failure.json()).toEqual({
      data: { executionKey: otherExecutionKey, assigned: true, scenario: "CLIENT_ERROR" }
    });
    expect(harness.store.assignmentFor(executionKey)?.scenario).toBe("SUCCESS");
    expect(harness.store.assignmentFor(otherExecutionKey)?.scenario).toBe("CLIENT_ERROR");
    expect(harness.store.receiptsFor()).toEqual([]);
  });

  it("requires admin authentication and a valid executionKey for scenario introspection", async () => {
    const executionKey = randomUUID();
    const unauthenticated = await scenario(executionKey, "wrong-bearer");
    expect(unauthenticated.status).toBe(401);
    await unauthenticated.arrayBuffer();

    const invalid = await fetch(`${baseUrl}/__control/scenarios?executionKey=not-a-uuid`, {
      headers: { authorization: `Bearer ${adminBearer}` }
    });
    expect(invalid.status).toBe(422);
    expect(await invalid.json()).toEqual(expect.objectContaining({ code: "INVALID_EXECUTION_KEY" }));
  });

  it("replays an exact assignment but rejects replacement without changing state", async () => {
    const executionKey = randomUUID();
    expect((await assign(executionKey, "SUCCESS")).status).toBe(200);
    expect((await assign(executionKey, "SUCCESS")).status).toBe(200);

    const conflict = await assign(executionKey, "SERVER_ERROR");
    expect(conflict.status).toBe(409);
    expect(harness.store.assignmentFor(executionKey)).toEqual({
      executionKey,
      scenario: "SUCCESS",
      timeoutMs: null
    });
    expect(harness.store.receiptsFor()).toEqual([]);
  });

  it("scenario introspection does not advance the receipt sequence", async () => {
    const firstExecutionKey = randomUUID();
    const secondExecutionKey = randomUUID();
    await assign(firstExecutionKey, "SUCCESS");
    await (await execute(firstExecutionKey)).arrayBuffer();

    await (await scenario(firstExecutionKey)).arrayBuffer();
    await (await scenario(firstExecutionKey)).arrayBuffer();

    await assign(secondExecutionKey, "SUCCESS");
    await (await execute(secondExecutionKey)).arrayBuffer();
    expect(harness.store.receiptsFor().map((receipt) => receipt.sequence)).toEqual([1, 2]);
  });

  it("requires body.executionKey to equal Idempotency-Key", async () => {
    const executionKey = randomUUID();
    await assign(executionKey, "SUCCESS");
    const response = await fetch(`${baseUrl}/v1/execute`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${executionBearer}`,
        "content-type": "application/json",
        "idempotency-key": executionKey
      },
      body: JSON.stringify(manifest(randomUUID()))
    });
    expect(response.status).toBe(409);
    await response.arrayBuffer();
    expect(harness.store.receiptsFor(executionKey)).toHaveLength(0);
  });

  it.each([
    ["SUCCESS", 200, "HTTP_200"],
    ["CLIENT_ERROR", 400, "HTTP_400"],
    ["SERVER_ERROR", 503, "HTTP_503"]
  ] as const)("returns deterministic %s behavior", async (scenario, status, responseIntent) => {
    const executionKey = randomUUID();
    await assign(executionKey, scenario);
    const response = await execute(executionKey);
    expect(response.status).toBe(status);
    if (scenario === "SUCCESS") {
      const parsed = await response.json() as { externalId?: unknown };
      expect(typeof parsed.externalId).toBe("string");
      expect(parsed.externalId).toMatch(/^cw005a-[0-9a-f]{24}$/u);
    } else {
      await response.arrayBuffer();
    }
    expect(harness.store.receiptsFor(executionKey)).toEqual([
      expect.objectContaining({ executionKey, idempotencyKey: executionKey, scenario, responseIntent })
    ]);
  });

  it("records a safe receipt before AMBIGUOUS_TIMEOUT with no provable HTTP response", async () => {
    const executionKey = randomUUID();
    await assign(executionKey, "AMBIGUOUS_TIMEOUT", 150);
    const pending = execute(executionKey).catch((error: unknown) => error);
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(harness.store.receiptsFor(executionKey)).toEqual([
      expect.objectContaining({ scenario: "AMBIGUOUS_TIMEOUT", responseIntent: "NO_PROVABLE_RESPONSE" })
    ]);
    expect(await pending).toBeInstanceOf(TypeError);
  });

  it("stores safe metadata only and counts every repeated network arrival", async () => {
    const executionKey = randomUUID();
    await assign(executionKey, "SUCCESS");
    await (await execute(executionKey)).arrayBuffer();
    await (await execute(executionKey)).arrayBuffer();
    const receipts = harness.store.receiptsFor(executionKey);
    expect(receipts).toHaveLength(2);
    const serialized = JSON.stringify(receipts);
    expect(serialized).not.toContain(executionBearer);
    expect(serialized).not.toContain("Authorization");
    expect(serialized).not.toContain('"body"');
    expect(receipts[0]?.requestBodySha256).toMatch(/^[0-9a-f]{64}$/u);
    expect(typeof receipts[0]?.requestBytes).toBe("number");
  });
});

describe("CW-005A durable Partner HTTP state", () => {
  it("serves persisted assignments and receipts after a store and server restart", async () => {
    const directory = mkdtempSync(join(tmpdir(), "cw005a-partner-server-restart-"));
    const statePath = join(directory, "state.json");
    const bootstrapPath = join(directory, "canonical-bootstrap.json");
    const bootstrapBytes = canonicalEmptyPartnerState();
    writeFileSync(bootstrapPath, bootstrapBytes);
    const bootstrapSha256 = createHash("sha256").update(bootstrapBytes).digest("hex");
    const executionKey = randomUUID();
    const firstStore = openDurableScenarioStore({
      statePath,
      bootstrap: { path: bootstrapPath, sha256: bootstrapSha256 }
    });
    const firstHarness = createPartnerMockServer(config, firstStore);
    let firstBaseUrl = "";
    try {
      await new Promise<void>((resolve, reject) => {
        firstHarness.server.once("error", reject);
        firstHarness.server.listen(0, "127.0.0.1", resolve);
      });
      firstBaseUrl = `http://127.0.0.1:${(firstHarness.server.address() as AddressInfo).port}`;
      const assigned = await fetch(`${firstBaseUrl}/__control/scenarios`, {
        method: "POST",
        headers: { authorization: `Bearer ${adminBearer}`, "content-type": "application/json" },
        body: JSON.stringify({ executionKey, scenario: "SUCCESS" })
      });
      expect(assigned.status).toBe(200);
      await assigned.arrayBuffer();
      const executed = await fetch(`${firstBaseUrl}/v1/execute`, {
        method: "POST",
        headers: {
          authorization: `Bearer ${executionBearer}`,
          "content-type": "application/json",
          "idempotency-key": executionKey
        },
        body: JSON.stringify(manifest(executionKey))
      });
      expect(executed.status).toBe(200);
      await executed.arrayBuffer();
    } finally {
      await new Promise<void>((resolve, reject) => {
        firstHarness.server.close((error) => error === undefined ? resolve() : reject(error));
        firstHarness.server.closeAllConnections();
      });
    }

    const restartedStore = openDurableScenarioStore({ statePath, bootstrap: null });
    const restartedHarness = createPartnerMockServer(config, restartedStore);
    try {
      await new Promise<void>((resolve, reject) => {
        restartedHarness.server.once("error", reject);
        restartedHarness.server.listen(0, "127.0.0.1", resolve);
      });
      const restartedBaseUrl =
        `http://127.0.0.1:${(restartedHarness.server.address() as AddressInfo).port}`;
      const scenarioUrl = new URL("/__control/scenarios", restartedBaseUrl);
      scenarioUrl.searchParams.set("executionKey", executionKey);
      const scenarioResponse = await fetch(scenarioUrl, {
        headers: { authorization: `Bearer ${adminBearer}` }
      });
      expect(scenarioResponse.status).toBe(200);
      expect(scenarioResponse.headers.get("cache-control")).toBe("no-store");
      expect(await scenarioResponse.json()).toEqual({
        data: { executionKey, assigned: true, scenario: "SUCCESS" }
      });

      const receiptsUrl = new URL("/__control/receipts", restartedBaseUrl);
      receiptsUrl.searchParams.set("executionKey", executionKey);
      const receiptsResponse = await fetch(receiptsUrl, {
        headers: { authorization: `Bearer ${adminBearer}` }
      });
      expect(receiptsResponse.status).toBe(200);
      expect(receiptsResponse.headers.get("cache-control")).toBe("no-store");
      const receiptBody = await receiptsResponse.json() as { data: Array<{ sequence: number }> };
      expect(receiptBody.data).toEqual([expect.objectContaining({ sequence: 1 })]);

      const replay = await fetch(`${restartedBaseUrl}/__control/scenarios`, {
        method: "POST",
        headers: { authorization: `Bearer ${adminBearer}`, "content-type": "application/json" },
        body: JSON.stringify({ executionKey, scenario: "SUCCESS" })
      });
      expect(replay.status).toBe(200);
      await replay.arrayBuffer();
      const conflict = await fetch(`${restartedBaseUrl}/__control/scenarios`, {
        method: "POST",
        headers: { authorization: `Bearer ${adminBearer}`, "content-type": "application/json" },
        body: JSON.stringify({ executionKey, scenario: "SERVER_ERROR" })
      });
      expect(conflict.status).toBe(409);
      await conflict.arrayBuffer();
      expect(restartedStore.assignmentFor(executionKey)?.scenario).toBe("SUCCESS");
      expect(restartedStore.receiptsFor(executionKey)).toHaveLength(1);

      writeFileSync(statePath, canonicalEmptyPartnerState());
      const notReady = await fetch(`${restartedBaseUrl}/readyz`);
      expect(notReady.status).toBe(500);
      await notReady.arrayBuffer();
    } finally {
      await new Promise<void>((resolve, reject) => {
        restartedHarness.server.close((error) => error === undefined ? resolve() : reject(error));
        restartedHarness.server.closeAllConnections();
      });
      rmSync(directory, { recursive: true, force: true });
    }
  });
});
