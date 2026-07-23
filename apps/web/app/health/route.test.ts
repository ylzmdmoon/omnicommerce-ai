import { describe, expect, it } from "vitest";

import { GET } from "./route";

describe("web health route", () => {
  it("reports the web process as alive", async () => {
    const response = GET();
    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({
      status: "ok",
      checks: { process: "ok" }
    });
  });
});
