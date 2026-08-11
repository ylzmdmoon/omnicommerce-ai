import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const productionFiles = ["commerce-execution-runtime.service.ts", "commerce-execution-runtime.controller.ts", "commerce-execution-runtime.schemas.ts", "request-builder.ts", "retry-equivalence.ts", "response-parser.ts", "credential-resolver.ts"];
describe("CW-004F-D2B network primitive gate", () => {
  it("allows direct HTTPS only in the approved transport and DNS only in the policy", () => { const source = productionFiles.map((file) => readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), "utf8")).join("\n"); for (const primitive of ["node:http", "node:https", "https." + "request", "fetch" + "(", "undici", "axios", "node:dns", "dns." + "lookup", "net." + "connect", "tls." + "connect", "eval" + "(", "Function" + "(", "child_" + "process"]) expect(source).not.toContain(primitive); const transport = readFileSync(fileURLToPath(new URL("./https-transport.ts", import.meta.url)), "utf8"); expect(transport).toContain('from "node:https"'); expect(transport).toContain('method: "POST"'); expect(transport).toContain("port: 443"); expect(transport).toContain('minVersion: "TLSv1.2"'); expect(transport).toContain("rejectUnauthorized: true"); expect(transport).toContain("lookup:"); });
  it("does not place the transport call in a database transaction callback", () => { const source = readFileSync(fileURLToPath(new URL("./commerce-execution-runtime.service.ts", import.meta.url)), "utf8"); expect(source).toContain("await this.transport.send"); expect(source).not.toMatch(/\$transaction[\s\S]{0,1000}transport\.send/u); });
  it("keeps every Accepted D2B dangerous component byte-for-byte unchanged in D3B2C", () => {
    const accepted = new Map([
      ["request-builder.ts", "e0aee5574ceec9a290684c87a78eefef41e0dedab874100b40372788420e2025"],
      ["https-transport.ts", "33e8bb13f76b95d3c2c8b4c6f97837e041ab8876041344c9ab7b794fcdcbd717"],
      ["dns-policy.ts", "c9549f5c8a17d6f6f717af72de5555ba2e924b5270ba476bb6469bd82a58c26b"],
      ["credential-resolver.ts", "eb2db6b82b121a4a6da27f8c4a2ac7a8416a64691c61f183969073f603920891"],
      ["response-parser.ts", "e825c2565bfa744c7e3d2d3e988e4f2051c17fe9571529aba7b524d2158640cc"]
    ]);
    for (const [file, expectedHash] of accepted) {
      const source = readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)));
      expect(createHash("sha256").update(source).digest("hex"), file).toBe(expectedHash);
    }
  });
});
