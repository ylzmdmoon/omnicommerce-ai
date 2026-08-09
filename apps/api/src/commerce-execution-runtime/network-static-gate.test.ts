import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { describe, expect, it } from "vitest";

const productionFiles = ["commerce-execution-runtime.service.ts", "commerce-execution-runtime.controller.ts", "commerce-execution-runtime.schemas.ts", "request-builder.ts", "response-parser.ts", "credential-resolver.ts"];
describe("CW-004F-D2B network primitive gate", () => {
  it("allows direct HTTPS only in the approved transport and DNS only in the policy", () => { const source = productionFiles.map((file) => readFileSync(fileURLToPath(new URL(`./${file}`, import.meta.url)), "utf8")).join("\n"); for (const primitive of ["node:http", "node:https", "https." + "request", "fetch" + "(", "undici", "axios", "node:dns", "dns." + "lookup", "net." + "connect", "tls." + "connect", "eval" + "(", "Function" + "(", "child_" + "process"]) expect(source).not.toContain(primitive); const transport = readFileSync(fileURLToPath(new URL("./https-transport.ts", import.meta.url)), "utf8"); expect(transport).toContain('from "node:https"'); expect(transport).toContain('method: "POST"'); expect(transport).toContain("port: 443"); expect(transport).toContain('minVersion: "TLSv1.2"'); expect(transport).toContain("rejectUnauthorized: true"); expect(transport).toContain("lookup:"); });
  it("does not place the transport call in a database transaction callback", () => { const source = readFileSync(fileURLToPath(new URL("./commerce-execution-runtime.service.ts", import.meta.url)), "utf8"); expect(source).toContain("await this.transport.send"); expect(source).not.toMatch(/\$transaction[\s\S]{0,1000}transport\.send/u); });
});
