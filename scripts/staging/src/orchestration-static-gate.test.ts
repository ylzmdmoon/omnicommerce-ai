import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

describe("CW-005A orchestration static safety gates", () => {
  it("requires human confirmation before Reconciliation, approval and release commands", () => {
    const source = readFileSync(resolve(import.meta.dirname, "lib/governance-flow.ts"), "utf8");
    const reconciliationGate = source.indexOf('requireHumanConfirmation("RECONCILIATION_FAILED"');
    const reconciliationCommand = source.indexOf('/resolve`');
    const approvalGate = source.indexOf('requireHumanConfirmation("RETRY_APPROVAL"');
    const approvalCommand = source.indexOf('/review`');
    const releaseGate = source.indexOf('requireHumanConfirmation("SUCCESSOR_RELEASE"');
    const releaseCommand = source.indexOf('/release`');
    expect(reconciliationGate).toBeGreaterThan(0);
    expect(reconciliationGate).toBeLessThan(reconciliationCommand);
    expect(approvalGate).toBeGreaterThan(0);
    expect(approvalGate).toBeLessThan(approvalCommand);
    expect(releaseGate).toBeGreaterThan(0);
    expect(releaseGate).toBeLessThan(releaseCommand);
  });

  it("stops Generation 2 after RELEASED and never invokes execute-once for it", () => {
    const source = readFileSync(resolve(import.meta.dirname, "run-cw005a-e2e.ts"), "utf8");
    const generation2Created = source.indexOf("const generation2 = await governUnknownToReleasedSuccessor");
    const functionEnd = source.indexOf("export async function runExternalE2e", generation2Created);
    const postCreation = source.slice(generation2Created, functionEnd);
    expect(generation2Created).toBeGreaterThan(0);
    expect(postCreation).not.toContain("executeQueuedTicket(");
    expect(postCreation).toContain("generation2Receipts.length !== 0");
    expect(postCreation).toContain("generation2AttemptCount: 0");
  });

  it("keeps the TLS proxy timeout above maximum D2B Profile timeout plus margin", () => {
    const caddyfile = readFileSync(resolve(import.meta.dirname, "../../../infra/staging/Caddyfile"), "utf8");
    const timeout = /response_header_timeout\s+([0-9]+)s/u.exec(caddyfile);
    expect(Number(timeout?.[1])).toBeGreaterThan(30);
  });
});
