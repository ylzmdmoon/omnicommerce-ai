import { describe, expect, it, vi } from "vitest";

import { PartnerControlClient } from "./partner-client.js";

const executionKey = "472c3e34-a0ea-48eb-a399-47b7f6b40050";

describe("CW-005A Partner control client", () => {
  it.each([
    [false, null],
    [true, "SUCCESS"],
    [true, "SERVER_ERROR"]
  ] as const)("reads an exact side-effect-free scenario state", async (assigned, scenario) => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: { executionKey, assigned, scenario }
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const client = new PartnerControlClient(
      new URL("https://partner.example.test"),
      "synthetic-admin-bearer",
      "partner.example.test",
      fetchImplementation
    );

    await expect(client.scenario(executionKey)).resolves.toEqual({ executionKey, assigned, scenario });
    expect(fetchImplementation).toHaveBeenCalledOnce();
    const [url, init] = fetchImplementation.mock.calls[0] ?? [];
    expect(url).toBeInstanceOf(URL);
    expect((url as URL).href).toBe(`https://partner.example.test/__control/scenarios?executionKey=${executionKey}`);
    expect(init?.method).toBeUndefined();
    expect(init?.body).toBeUndefined();
  });

  it("fails closed on a malformed scenario response", async () => {
    const fetchImplementation = vi.fn<typeof fetch>().mockResolvedValue(new Response(JSON.stringify({
      data: { executionKey, assigned: false, scenario: "SUCCESS" }
    }), { status: 200, headers: { "content-type": "application/json" } }));
    const client = new PartnerControlClient(
      new URL("https://partner.example.test"),
      "synthetic-admin-bearer",
      "partner.example.test",
      fetchImplementation
    );
    await expect(client.scenario(executionKey)).rejects.toThrow("scenario query failed");
  });
});
