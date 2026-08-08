import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const files = [new URL("./commerce-execution.controller.ts", import.meta.url), new URL("./commerce-execution.service.ts", import.meta.url), new URL("./commerce-execution.schemas.ts", import.meta.url), new URL("../../../../packages/database/src/commerce-execution-profile.ts", import.meta.url)];

describe("CW-004F-D2A no-network production gate", () => {
  it("contains no network, DNS, process, secret-resolution or execution-runtime primitive", () => {
    const source = files.map((file) => readFileSync(fileURLToPath(file), "utf8")).join("\n");
    for (const forbidden of ["fetch" + "(", "axios", "undici", "http." + "request", "https." + "request", "net." + "connect", "tls." + "connect", "dns." + "lookup", "dns." + "resolve", "child_" + "process", "cu" + "rl", "wg" + "et", "read" + "Secret", "resolve" + "Credential", "Execution" + "Attempt", "External" + "Response", "Retry" + "Policy", "Lease" + "Owner"]) expect(source).not.toContain(forbidden);
  });
});
