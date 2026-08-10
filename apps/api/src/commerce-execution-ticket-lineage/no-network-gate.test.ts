import { readFileSync } from "node:fs";

import { describe, expect, it } from "vitest";

const productionFiles = [
  new URL("./commerce-execution-ticket-lineage.controller.ts", import.meta.url),
  new URL("./commerce-execution-ticket-lineage.service.ts", import.meta.url),
  new URL("./commerce-execution-ticket-lineage.schemas.ts", import.meta.url),
  new URL("./commerce-execution-ticket-lineage.module.ts", import.meta.url),
  new URL("../../../../packages/database/src/commerce-execution-ticket-lineage.ts", import.meta.url)
];
const forbidden = [
  /node:(?:https|http|dns|net|tls)/u, /\bfetch\s*\(/u, /\bundici\b/u, /\baxios\b/u,
  /\b(?:dns\.)?lookup\s*\(/u, /\b(?:net|tls)\.connect\s*\(/u, /\bWebSocket\b/u,
  /ExecutionHttpsTransport/u, /ExecutionCredentialResolver/u, /ExecutionDnsResolver/u,
  /\bclaimCommerceExecutionAttempt\b/u, /\bmarkCommerceExecutionInFlight\b/u, /\bcompleteCommerceExecutionAttempt\b/u,
  /commerceExecutionAttempt\.create/u, /\bexecuteCommerceExecutionOnce\b/u,
  /INSERT\s+INTO\s+["']?commerce_execution_attempt/iu
];

describe("CW-004F-D3B2B strict no-network and no-Attempt gate", () => {
  it("contains no network, Transport, DNS, Credential Resolver, execution command or Attempt creation capability", () => {
    for (const file of productionFiles) {
      const source = readFileSync(file, "utf8");
      for (const pattern of forbidden) expect(source, `${file.pathname} contains ${pattern}`).not.toMatch(pattern);
    }
  });
});
