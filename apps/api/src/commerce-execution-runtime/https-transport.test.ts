import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.hoisted(() => vi.fn());
vi.mock("node:https", () => ({ request: requestMock }));

import { NodeHttpsExecutionTransport } from "./https-transport.js";

class FakeClient extends EventEmitter {
  endedBody: Buffer | null = null; endCallCount = 0; destroyed = false; timeoutMs = 0;
  constructor(private readonly respond: () => void) { super(); }
  setTimeout(value: number): void { this.timeoutMs = value; }
  end(body: Buffer): void { this.endCallCount += 1; this.endedBody = body; this.respond(); }
  destroy(): void { this.destroyed = true; }
}

type LookupResult = string | Array<{ address: string; family: number }>;
type CapturedLookup = (host: string, options: { all?: boolean }, callback: (error: null, result: LookupResult, family?: number) => void) => void;

describe("CW-004F-D2B pinned HTTPS transport", () => {
  beforeEach(() => requestMock.mockReset());
  it("pins Node 22 connection selection and supports scalar and all=true lookup callback contracts", async () => {
    let options!: Record<string, unknown>; let callback!: (response: EventEmitter & { headers: Record<string, string>; statusCode: number; complete: boolean }) => void; let client!: FakeClient;
    requestMock.mockImplementation((value: unknown, handler: unknown) => { options = value as Record<string, unknown>; callback = handler as typeof callback; client = new FakeClient(() => { const response = Object.assign(new EventEmitter(), { headers: { "content-type": "application/json" }, statusCode: 200, complete: true }); callback(response); queueMicrotask(() => { response.emit("data", Buffer.from('{"id":"ok"}')); response.emit("end"); }); }); return client; });
    const promise = new NodeHttpsExecutionTransport().send({ host: "api.partner.example", path: "/v1/orders", pinnedAddress: "8.8.8.8", pinnedAddressFamily: 4, ticketId: "11111111-1111-4111-8111-111111111111", body: Buffer.from("{}"), bearerToken: "opaque-secret", timeoutMs: 1234, maxResponseBytes: 1024 });
    expect(options).toMatchObject({ protocol: "https:", hostname: "api.partner.example", port: 443, path: "/v1/orders", method: "POST", agent: false, autoSelectFamily: false, family: 4, rejectUnauthorized: true, minVersion: "TLSv1.2", servername: "api.partner.example" });
    const headers = options.headers as Record<string, string | number>; expect(Object.keys(headers).sort()).toEqual(["Accept", "Accept-Encoding", "Authorization", "Content-Length", "Content-Type", "Idempotency-Key", "User-Agent"].sort()); expect(headers).toMatchObject({ "Content-Type": "application/json", Accept: "application/json", "Accept-Encoding": "identity", "Idempotency-Key": "11111111-1111-4111-8111-111111111111", Authorization: "Bearer opaque-secret", "Content-Length": 2 });
    const lookup = options.lookup as CapturedLookup;
    const scalar = await new Promise<{ result: LookupResult; family: number | undefined }>((resolve) => lookup("ignored", {}, (_error, result, family) => resolve({ result, family })));
    expect(scalar).toEqual({ result: "8.8.8.8", family: 4 });
    const all = await new Promise<{ result: LookupResult; family: number | undefined }>((resolve) => lookup("ignored", { all: true }, (_error, result, family) => resolve({ result, family })));
    expect(all).toEqual({ result: [{ address: "8.8.8.8", family: 4 }], family: undefined });
    expect(Array.isArray(all.result)).toBe(true);
    expect(all.result).not.toEqual([{ address: undefined, family: 4 }]);

    expect(client.endedBody).toBeNull();
    expect(client.endCallCount).toBe(0);
    const socket = Object.assign(new EventEmitter(), { remoteAddress: "8.8.8.8" });
    client.emit("socket", socket);
    expect(client.endedBody).toBeNull();
    socket.emit("secureConnect");
    await expect(promise).resolves.toMatchObject({ statusCode: 200, complete: true });
    expect(client.endedBody?.toString()).toBe("{}");
    expect(client.endCallCount).toBe(1);
    expect(client.timeoutMs).toBe(1234);
  });

  it("writes the body exactly once even if secureConnect is emitted for more than one socket", async () => {
    let callback!: (response: EventEmitter & { headers: Record<string, string>; statusCode: number; complete: boolean }) => void; let client!: FakeClient;
    requestMock.mockImplementation((_value: unknown, handler: unknown) => { callback = handler as typeof callback; client = new FakeClient(() => { const response = Object.assign(new EventEmitter(), { headers: { "content-type": "application/json" }, statusCode: 204, complete: true }); callback(response); queueMicrotask(() => response.emit("end")); }); return client; });
    const promise = new NodeHttpsExecutionTransport().send({ host: "api.partner.example", path: "/v1/orders", pinnedAddress: "8.8.8.8", pinnedAddressFamily: 4, ticketId: "11111111-1111-4111-8111-111111111111", body: Buffer.from("once"), bearerToken: null, timeoutMs: 1000, maxResponseBytes: 1024 });
    const firstSocket = Object.assign(new EventEmitter(), { remoteAddress: "8.8.8.8" });
    const secondSocket = Object.assign(new EventEmitter(), { remoteAddress: "8.8.8.8" });
    client.emit("socket", firstSocket);
    client.emit("socket", secondSocket);
    firstSocket.emit("secureConnect");
    secondSocket.emit("secureConnect");
    await expect(promise).resolves.toMatchObject({ statusCode: 204, complete: true });
    expect(client.endedBody?.toString()).toBe("once");
    expect(client.endCallCount).toBe(1);
  });

  it("rejects a remote-address mismatch before writing the body", async () => { let client!: FakeClient; requestMock.mockImplementation(() => { client = new FakeClient(() => undefined); return client; }); const promise = new NodeHttpsExecutionTransport().send({ host: "api.partner.example", path: "/v1/orders", pinnedAddress: "8.8.8.8", pinnedAddressFamily: 4, ticketId: "11111111-1111-4111-8111-111111111111", body: Buffer.from("secret-body"), bearerToken: null, timeoutMs: 1000, maxResponseBytes: 1024 }); const socket = Object.assign(new EventEmitter(), { remoteAddress: "9.9.9.9" }); client.emit("socket", socket); socket.emit("secureConnect"); await expect(promise).rejects.toMatchObject({ code: "REMOTE_ADDRESS_MISMATCH" }); expect(client.endedBody).toBeNull(); });
});
