import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const files = [new URL("./commerce-dispatch.controller.ts", import.meta.url), new URL("./commerce-dispatch.service.ts", import.meta.url), new URL("./commerce-dispatch.schemas.ts", import.meta.url), new URL("../../../../packages/database/src/commerce-dispatch.ts", import.meta.url)];

describe("CW-004F-D1 no-network production gate", () => {
  it("contains no network, process, credential or execution-runtime primitive", () => {
    const source = files.map((file) => readFileSync(fileURLToPath(file), "utf8")).join("\n");
    for (const forbidden of ["fetch" + "(", "axios", "undici", "http." + "request", "https." + "request", "net." + "connect", "tls." + "connect", "dns." + "lookup", "child_" + "process", "cu" + "rl", "wg" + "et", "Execution" + "Attempt", "Connector" + "Token", "External" + "Response"]) expect(source).not.toContain(forbidden);
  });
});
