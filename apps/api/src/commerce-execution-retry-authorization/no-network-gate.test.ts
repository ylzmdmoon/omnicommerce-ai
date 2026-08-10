import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const productionFiles = [
  new URL("./commerce-execution-retry-authorization.controller.ts", import.meta.url),
  new URL("./commerce-execution-retry-authorization.service.ts", import.meta.url),
  new URL("./commerce-execution-retry-authorization.schemas.ts", import.meta.url),
  new URL("./commerce-execution-retry-authorization.module.ts", import.meta.url),
  new URL("../../../../packages/database/src/commerce-execution-retry-authorization.ts", import.meta.url)
];
const networkForbidden = [/node:(?:https|http|dns|net|tls)/u, /\bfetch\s*\(/u, /\bundici\b/u, /\baxios\b/u, /\b(?:dns\.)?lookup\s*\(/u, /\b(?:net|tls)\.connect\s*\(/u, /\bWebSocket\b/u, /ExecutionHttpsTransport/u, /ExecutionCredentialResolver/u, /ExecutionDnsResolver/u];
const executionForbidden = [/\bqueueCommerceAdapterDispatch\b/u, /\bclaimCommerceExecutionAttempt\b/u, /\bmarkCommerceExecutionInFlight\b/u, /\bcompleteCommerceExecutionAttempt\b/u, /INSERT\s+(?:INTO\s+)?["']?commerce_execution_(?:ticket|attempt)/iu];

describe("CW-004F-D3B1 strict no-network and no-retry gate", () => {
  it("contains no network, Transport, DNS, Credential Resolver or Execution mutation capability", () => { for (const file of productionFiles) { const source = readFileSync(file, "utf8"); for (const pattern of [...networkForbidden, ...executionForbidden]) expect(source, `${file.pathname} contains ${pattern}`).not.toMatch(pattern); } });
});
