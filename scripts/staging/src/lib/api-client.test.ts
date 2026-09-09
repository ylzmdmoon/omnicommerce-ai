import { describe, expect, it, vi } from "vitest";

import { ApiProblemError, StagingApiClient } from "./api-client.js";

function response(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "cache-control": "no-store", "content-type": "application/json", ...headers } });
}

describe("CW-005A staging API client", () => {
  it("accepts a weak login ETag without treating it as an aggregate version", async () => {
    const fetchImplementation = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ data: { accessToken: "safe-login-token" } }, 200, { etag: 'W/"synthetic-login-etag"' }))
      .mockResolvedValueOnce(response({ data: { id: "authenticated" } }, 200, { etag: '"v1"' }));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), fetchImplementation });

    const login = await client.login({ email: "operator@example.invalid", password: "safe-test-password", organizationId: "00000000-0000-5000-8000-000000000001" });
    expect(login).toMatchObject({ status: 200, etag: 'W/"synthetic-login-etag"', version: null });
    await client.get("/api/v1/resource/id");
    expect(fetchImplementation.mock.calls[1]?.[1]?.headers).toMatchObject({ authorization: "Bearer safe-login-token" });
  });

  it("accepts a login response without an ETag", async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(response({ data: { accessToken: "safe-login-token" } }));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), fetchImplementation });

    await expect(client.login({ email: "operator@example.invalid", password: "safe-test-password", organizationId: "00000000-0000-5000-8000-000000000001" })).resolves.toMatchObject({
      status: 200,
      etag: null,
      version: null
    });
  });

  it("still rejects a login response without Cache-Control: no-store", async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(new Response(
      JSON.stringify({ data: { accessToken: "safe-login-token" } }),
      { status: 200, headers: { "content-type": "application/json", etag: 'W/"synthetic-login-etag"' } }
    ));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), fetchImplementation });

    await expect(client.login({ email: "operator@example.invalid", password: "safe-test-password", organizationId: "00000000-0000-5000-8000-000000000001" })).rejects.toThrow("Cache-Control: no-store");
  });

  it("handles strong ETags, If-None-Match and exact Idempotency-Key reuse", async () => {
    const fetchImplementation = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ data: { id: "first" } }, 201, { etag: '"v1"' }))
      .mockResolvedValueOnce(response({ data: { id: "first" } }, 201, { etag: '"v1"' }));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), accessToken: "safe-test-token", fetchImplementation });
    const options = { idempotencyKey: "00000000-0000-5000-8000-000000000001", ifNoneMatch: "*" as const };
    const first = await client.command("/api/v1/commerce-intents", {}, options);
    const replay = await client.command("/api/v1/commerce-intents", {}, options);
    expect(first.version).toBe(1);
    expect(replay.body).toEqual(first.body);
    for (const call of fetchImplementation.mock.calls) {
      const init = call[1]!;
      expect(init.headers).toMatchObject({ "idempotency-key": options.idempotencyKey, "if-none-match": "*" });
    }
  });

  it("passes original strong If-Match and rejects weak/invalid returned ETags", async () => {
    const fetchImplementation = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ data: { version: 2 } }, 200, { etag: '"v2"' }))
      .mockResolvedValueOnce(response({ data: { version: 2 } }, 200, { etag: 'W/"v2"' }));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), fetchImplementation });
    await client.command("/api/v1/resource/id/action", {}, { idempotencyKey: "00000000-0000-5000-8000-000000000002", ifMatch: '"v1"' });
    expect(fetchImplementation.mock.calls[0]?.[1]?.headers).toMatchObject({ "if-match": '"v1"' });
    await expect(client.get("/api/v1/resource/id")).rejects.toThrow("invalid strong ETag");
    await expect(client.command("/api/v1/resource/id/action", {}, { idempotencyKey: "00000000-0000-5000-8000-000000000002", ifMatch: 'W/"v1"' })).rejects.toThrow("strong aggregate ETag");
    expect(fetchImplementation).toHaveBeenCalledTimes(2);
  });

  it("rejects a missing ETag on the normal versioned API path", async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(response({ data: { id: "missing-version" } }));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), fetchImplementation });

    await expect(client.get("/api/v1/resource/id")).rejects.toThrow("invalid strong ETag: missing");
  });

  it("parses structured problems with safe correlation diagnostics", async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(response({ code: "STATE_CONFLICT", message: "State conflict", correlationId: "safe-correlation" }, 409));
    const client = new StagingApiClient({ baseUrl: new URL("https://api.staging.example/"), fetchImplementation });
    await expect(client.command("/api/v1/resource/id/action", {}, { idempotencyKey: "00000000-0000-5000-8000-000000000003" })).rejects.toMatchObject({ status: 409, code: "STATE_CONFLICT", correlationId: "safe-correlation", path: "/api/v1/resource/id/action" } satisfies Partial<ApiProblemError>);
  });
});
