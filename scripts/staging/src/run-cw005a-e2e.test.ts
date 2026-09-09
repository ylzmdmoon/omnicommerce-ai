import { describe, expect, it } from "vitest";

import { loadExternalE2eConfig, parseScenarioArguments } from "./run-cw005a-e2e.js";

describe("CW-005A E2E runner control boundary", () => {
  it("does not access external endpoints unless explicitly enabled", () => {
    expect(loadExternalE2eConfig({}, ["--scenario", "all"])).toBeNull();
  });

  it("requires explicit, independent human confirmation flags", () => {
    expect(parseScenarioArguments(["--scenario", "all"]).confirmations).toEqual({ reconciliationFailed: false, retryApproval: false, release: false });
    expect(parseScenarioArguments([
      "--scenario", "retry-success",
      "--confirm-reconciliation-failed",
      "--confirm-retry-approval",
      "--confirm-release"
    ])).toEqual({ scenario: "retry-success", confirmations: { reconciliationFailed: true, retryApproval: true, release: true } });
  });

  it("accepts the standard pnpm argument separator forwarded by the root script", () => {
    expect(parseScenarioArguments(["--", "--scenario", "success"])).toEqual({
      scenario: "success",
      confirmations: { reconciliationFailed: false, retryApproval: false, release: false }
    });
  });

  it("rejects HTTP, host drift and ambiguous timeouts that do not exceed D2B timeout", () => {
    const base = {
      CW005A_EXTERNAL_E2E: "1",
      CW005A_RUN_ID: "pilot",
      CW005A_API_BASE_URL: "https://api.staging.example/",
      CW005A_PARTNER_BASE_URL: "https://partner.staging.example/",
      CW005A_EXPECTED_PARTNER_HOST: "partner.staging.example",
      CW005A_PARTNER_ADMIN_BEARER: "admin-secret-from-test-environment-only",
      CW005A_ORGANIZATION_ID: "00000000-0000-5000-8000-000000000001",
      CW005A_MEMBER_ID: "00000000-0000-5000-8000-000000000002",
      CW005A_LEARNING_ID: "00000000-0000-5000-8000-000000000003",
      CW005A_STAGING_USER_EMAIL: "operator@example.invalid",
      CW005A_STAGING_USER_PASSWORD: "test-password-not-a-secret",
      CW005A_PARTNER_CREDENTIAL_REF: "cw005a.partner",
      CW005A_REQUEST_TIMEOUT_MS: "3000",
      CW005A_PARTNER_AMBIGUOUS_TIMEOUT_MS: "8000",
      CW005A_ASSERT_DATABASE_URL: "postgresql://readonly:test-only@db.staging.example/cw005a",
      CW005A_EXPECTED_DATABASE_NAME: "cw005a"
    };
    expect(loadExternalE2eConfig(base, [])?.partnerHost).toBe("partner.staging.example");
    expect(() => loadExternalE2eConfig({ ...base, CW005A_API_BASE_URL: "http://api.staging.example/" }, [])).toThrow("HTTPS");
    expect(() => loadExternalE2eConfig({ ...base, CW005A_EXPECTED_PARTNER_HOST: "other.staging.example" }, [])).toThrow("exactly match");
    expect(() => loadExternalE2eConfig({ ...base, CW005A_PARTNER_AMBIGUOUS_TIMEOUT_MS: "3000" }, [])).toThrow("must exceed");
  });

  it("contains no automatic retry/worker/scheduler/poller mode", () => {
    expect(() => parseScenarioArguments(["--auto-retry"])).toThrow("Unknown CW005A argument");
    expect(() => parseScenarioArguments(["--scenario", "generation3"])).toThrow("invalid");
  });
});
