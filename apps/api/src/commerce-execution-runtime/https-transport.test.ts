import { EventEmitter } from "node:events";

import { beforeEach, describe, expect, it, vi } from "vitest";

const requestMock = vi.hoisted(() => vi.fn());
vi.mock("node:https", () => ({ request: requestMock }));

import { NodeHttpsExecutionTransport } from "./https-transport.js";

class FakeClient extends EventEmitter {
  endedBody: Buffer | null = null; destroyed = false; timeoutMs = 0;
  constructor(private readonly respond: () => void) { super(); }
  setTimeout(value: number): void { this.timeoutMs = value; }
  end(body: Buffer): void { this.endedBody = body; this.respond(); }
  destroy(): void { this.destroyed = true; }
}

describe("CW-004F-D2B pinned HTTPS transport", () => {
  beforeEach(() => requestMock.mockReset());
  it("uses POST/443/TLS1.2, an exact allowlist and writes only after pinned remote verification", async () => {
    let options!: Record<string, unknown>; let callback!: (response: EventEmitter & { headers: Record<string, string>; statusCode: number; complete: boolean }) => void; let client!: FakeClient;
    requestMock.mockImplementation((value: unknown, handler: unknown) => { options = value as Record<string, unknown>; callback = handler as typeof callback; client = new FakeClient(() => { const response = Object.assign(new EventEmitter(), { headers: { "content-type": "application/json" }, statusCode: 200, complete: true }); callback(response); queueMicrotask(() => { response.emit("data", Buffer.from('{"id":"ok"}')); response.emit("end"); }); }); return client; });
    const promise = new NodeHttpsExecutionTransport().send({ host: "api.partner.example", path: "/v1/orders", pinnedAddress: "8.8.8.8", pinnedAddressFamily: 4, ticketId: "11111111-1111-4111-8111-111111111111", body: Buffer.from("{}"), bearerToken: "opaque-secret", timeoutMs: 1234, maxResponseBytes: 1024 });
    expect(options).toMatchObject({ protocol: "https:", hostname: "api.partner.example", port: 443, path: "/v1/orders", method: "POST", rejectUnauthorized: true, minVersion: "TLSv1.2", servername: "api.partner.example" }); const headers = options.headers as Record<string, string | number>; expect(Object.keys(headers).sort()).toEqual(["Accept", "Accept-Encoding", "Authorization", "Content-Length", "Content-Type", "Idempotency-Key", "User-Agent"].sort()); expect(headers).toMatchObject({ "Accept-Encoding": "identity", "Idempotency-Key": "11111111-1111-4111-8111-111111111111", Authorization: "Bearer opaque-secret" });
    const lookup = options.lookup as (host: string, options: object, callback: (error: null, address: string, family: number) => void) => void; const pinned = await new Promise<{ address: string; family: number }>((resolve) => lookup("ignored", {}, (_error, address, family) => resolve({ address, family }))); expect(pinned).toEqual({ address: "8.8.8.8", family: 4 }); expect(client.endedBody).toBeNull(); const socket = Object.assign(new EventEmitter(), { remoteAddress: "8.8.8.8" }); client.emit("socket", socket); expect(client.endedBody).toBeNull(); socket.emit("secureConnect"); await expect(promise).resolves.toMatchObject({ statusCode: 200, complete: true }); expect(client.endedBody?.toString()).toBe("{}"); expect(client.timeoutMs).toBe(1234);
  });
  it("rejects a remote-address mismatch before writing the body", async () => { let client!: FakeClient; requestMock.mockImplementation(() => { client = new FakeClient(() => undefined); return client; }); const promise = new NodeHttpsExecutionTransport().send({ host: "api.partner.example", path: "/v1/orders", pinnedAddress: "8.8.8.8", pinnedAddressFamily: 4, ticketId: "11111111-1111-4111-8111-111111111111", body: Buffer.from("secret-body"), bearerToken: null, timeoutMs: 1000, maxResponseBytes: 1024 }); const socket = Object.assign(new EventEmitter(), { remoteAddress: "9.9.9.9" }); client.emit("socket", socket); socket.emit("secureConnect"); await expect(promise).rejects.toMatchObject({ code: "REMOTE_ADDRESS_MISMATCH" }); expect(client.endedBody).toBeNull(); });
});
