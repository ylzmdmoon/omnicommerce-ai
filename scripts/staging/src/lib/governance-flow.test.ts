import { describe, expect, it } from "vitest";

import { requireHumanConfirmation, type HumanConfirmationSet } from "./governance-flow.js";

describe("CW-005A explicit human governance gates", () => {
  const none: HumanConfirmationSet = { reconciliationFailed: false, retryApproval: false, release: false };

  it("blocks Reconciliation FAILED, Retry APPROVE and Successor RELEASE independently", () => {
    expect(() => requireHumanConfirmation("RECONCILIATION_FAILED", none)).toThrow("HUMAN_CONFIRMATION_REQUIRED:RECONCILIATION_FAILED");
    expect(() => requireHumanConfirmation("RETRY_APPROVAL", none)).toThrow("HUMAN_CONFIRMATION_REQUIRED:RETRY_APPROVAL");
    expect(() => requireHumanConfirmation("SUCCESSOR_RELEASE", none)).toThrow("HUMAN_CONFIRMATION_REQUIRED:SUCCESSOR_RELEASE");
  });

  it("requires the operator to explicitly grant all three decisions", () => {
    const all: HumanConfirmationSet = { reconciliationFailed: true, retryApproval: true, release: true };
    expect(() => requireHumanConfirmation("RECONCILIATION_FAILED", all)).not.toThrow();
    expect(() => requireHumanConfirmation("RETRY_APPROVAL", all)).not.toThrow();
    expect(() => requireHumanConfirmation("SUCCESSOR_RELEASE", all)).not.toThrow();
  });
});
