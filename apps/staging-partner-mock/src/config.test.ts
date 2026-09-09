import { describe, expect, it } from "vitest";

import { loadPartnerMockConfig } from "./config.js";

describe("CW-005A Partner Mock configuration", () => {
  it("rejects missing, short, or shared credentials without exposing values", () => {
    expect(() => loadPartnerMockConfig({})).toThrow("CW005A_PARTNER_EXECUTION_BEARER");
    const shared = "shared-test-bearer-value-with-at-least-32-characters";
    expect(() => loadPartnerMockConfig({
      CW005A_PARTNER_EXECUTION_BEARER: shared,
      CW005A_PARTNER_ADMIN_BEARER: shared
    })).toThrow("must differ");
  });

  it("requires a normalized absolute state path and paired bootstrap identity", () => {
    const base = {
      CW005A_PARTNER_EXECUTION_BEARER: "execution-test-bearer-value-with-at-least-32-chars",
      CW005A_PARTNER_ADMIN_BEARER: "admin-test-bearer-value-with-at-least-32-characters"
    };
    expect(() => loadPartnerMockConfig(base)).toThrow("CW005A_PARTNER_STATE_PATH");
    expect(() => loadPartnerMockConfig({
      ...base,
      CW005A_PARTNER_STATE_PATH: "relative/state.json"
    })).toThrow("normalized absolute path");
    expect(() => loadPartnerMockConfig({
      ...base,
      CW005A_PARTNER_STATE_PATH: "/var/lib/cw005a-partner/state/state.json",
      CW005A_PARTNER_BOOTSTRAP_PATH: "/run/cw005a-partner-bootstrap/canonical.json"
    })).toThrow("must be supplied together");
    expect(loadPartnerMockConfig({
      ...base,
      CW005A_PARTNER_STATE_PATH: "/var/lib/cw005a-partner/state/state.json",
      CW005A_PARTNER_BOOTSTRAP_PATH: "/run/cw005a-partner-bootstrap/canonical.json",
      CW005A_PARTNER_BOOTSTRAP_SHA256: "a".repeat(64)
    })).toEqual(expect.objectContaining({
      statePath: "/var/lib/cw005a-partner/state/state.json",
      canonicalBootstrap: {
        path: "/run/cw005a-partner-bootstrap/canonical.json",
        sha256: "a".repeat(64)
      }
    }));
  });
});
