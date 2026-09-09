import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const productionFiles = ["commerce-execution-runtime.service.ts", "commerce-execution-runtime.controller.ts", "commerce-execution-runtime.schemas.ts", "request-builder.ts", "retry-equivalence.ts", "response-parser.ts", "credential-resolver.ts"];
describe("CW-004F-D2B network primitive gate", () => {
  it("allows direct HTTPS only in the approved transport and locks the Human-Reviewed Node 22 compatibility controls", () => {
    const source = productionFiles.map((file) => readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), "utf8")).join("\n");
    for (const primitive of ["node:http", "node:https", "https." + "request", "fetch" + "(", "undici", "axios", "node:dns", "dns." + "lookup", "net." + "connect", "tls." + "connect", "eval" + "(", "Function" + "(", "child_" + "process"]) expect(source).not.toContain(primitive);
    const transport = readFileSync(fileURLToPath(new URL("./https-transport.ts", import.meta.url)), "utf8");
    for (const required of [
      'from "node:https"',
      'method: "POST"',
      "port: 443",
      "agent: false",
      "autoSelectFamily: false",
      "family: input.pinnedAddressFamily",
      "if (options.all === true)",
      "callback(null, [{ address: input.pinnedAddress, family: input.pinnedAddressFamily }])",
      'minVersion: "TLSv1.2"',
      "rejectUnauthorized: true",
      "comparableAddress(remoteAddress) !== comparableAddress(input.pinnedAddress)",
      "if (settled || bodyWritten) return"
    ]) expect(transport).toContain(required);
    for (const forbidden of [
      "rejectUnauthorized: false",
      "NODE_TLS_REJECT_UNAUTHORIZED",
      "setDefaultAutoSelectFamily",
      'from "node:http"',
      'protocol: "http:"',
      "fetch(",
      "axios"
    ]) expect(transport).not.toContain(forbidden);
    expect(transport).not.toMatch(/\b(?:for|while)\s*\([^)]*(?:retry|attempt)/iu);
  });
  it("does not place the transport call in a database transaction callback", () => { const source = readFileSync(fileURLToPath(new URL("./commerce-execution-runtime.service.ts", import.meta.url)), "utf8"); expect(source).toContain("await this.transport.send"); expect(source).not.toMatch(/\$transaction[\s\S]{0,1000}transport\.send/u); });
  it("keeps four Accepted dangerous components byte-for-byte unchanged and locks the P6 transport exception", () => {
    const unchangedAccepted = new Map([
      ["request-builder.ts", "e0aee5574ceec9a290684c87a78eefef41e0dedab874100b40372788420e2025"],
      ["dns-policy.ts", "c9549f5c8a17d6f6f717af72de5555ba2e924b5270ba476bb6469bd82a58c26b"],
      ["credential-resolver.ts", "eb2db6b82b121a4a6da27f8c4a2ac7a8416a64691c61f183969073f603920891"],
      ["response-parser.ts", "e825c2565bfa744c7e3d2d3e988e4f2051c17fe9571529aba7b524d2158640cc"]
    ]);
    for (const [file, expectedHash] of unchangedAccepted) {
      const source = readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)));
      expect(createHash("sha256").update(source).digest("hex"), file).toBe(expectedHash);
    }
    const p6Transport = readFileSync(fileURLToPath(new URL("./https-transport.ts", import.meta.url)));
    expect(createHash("sha256").update(p6Transport).digest("hex"), "explicit Human-Reviewed Node 22 transport compatibility exception").toBe("beee0b9774ecf8669999367dcd67523c4a349cbb46423ed05a135e127194a1cd");
  });
});
