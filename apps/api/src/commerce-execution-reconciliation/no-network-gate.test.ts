import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const productionFiles = [
  new URL("./commerce-execution-reconciliation.controller.ts", import.meta.url),
  new URL("./commerce-execution-reconciliation.service.ts", import.meta.url),
  new URL("./commerce-execution-reconciliation.schemas.ts", import.meta.url),
  new URL("./commerce-execution-reconciliation.module.ts", import.meta.url),
  new URL("../../../../packages/database/src/commerce-execution-reconciliation.ts", import.meta.url)
];
const forbidden = [/node:(?:https|http|dns|net|tls)/u, /\bfetch\s*\(/u, /\bundici\b/u, /\baxios\b/u, /\b(?:dns\.)?lookup\s*\(/u, /\b(?:net|tls)\.connect\s*\(/u, /EXECUTION_HTTPS_TRANSPORT/u, /ExecutionCredentialResolver/u, /ExecutionDnsResolver/u];

describe("CW-004F-D3A strict no-network gate", () => {
  it("contains no network, D2B Transport, DNS or Credential Resolver capability", () => { for (const file of productionFiles) { const source = readFileSync(file, "utf8"); for (const pattern of forbidden) expect(source, `${file.pathname} contains ${pattern}`).not.toMatch(pattern); } });
});
