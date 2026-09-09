import { describe, expect, it } from "vitest";

import { databaseNameFromUrl, requireHttpsOrigin, requireStagingDatabaseIdentity } from "./staging-environment.js";

describe("CW-005A staging environment guard", () => {
  it("requires exact staging environment and database identity", () => {
    expect(() => requireStagingDatabaseIdentity({
      CW005A_ENVIRONMENT: "production",
      CW005A_BOOTSTRAP_DATABASE_URL: "postgresql://user:secret@db.example/cw005a",
      CW005A_EXPECTED_DATABASE_NAME: "cw005a",
      CW005A_ORGANIZATION_KEY: "pilot"
    })).toThrow("must equal staging");
    expect(() => requireStagingDatabaseIdentity({
      CW005A_ENVIRONMENT: "staging",
      CW005A_BOOTSTRAP_DATABASE_URL: "postgresql://user:secret@db.example/wrong",
      CW005A_EXPECTED_DATABASE_NAME: "cw005a",
      CW005A_ORGANIZATION_KEY: "pilot"
    })).toThrow("do not match exactly");
    expect(requireStagingDatabaseIdentity({
      CW005A_ENVIRONMENT: "staging",
      CW005A_BOOTSTRAP_DATABASE_URL: "postgresql://user:secret@db.example/cw005a",
      CW005A_EXPECTED_DATABASE_NAME: "cw005a",
      CW005A_ORGANIZATION_KEY: "pilot"
    }).expectedDatabaseName).toBe("cw005a");
  });

  it("does not leak URL credentials in database guard errors", () => {
    const secret = "credential-must-not-leak";
    let message = "";
    try { databaseNameFromUrl(`mysql://user:${secret}@db.example/cw005a`); } catch (error) { message = (error as Error).message; }
    expect(message).not.toContain(secret);
  });

  it("accepts only credential-free HTTPS external origins", () => {
    expect(requireHttpsOrigin("https://api.staging.example/", "API").hostname).toBe("api.staging.example");
    expect(() => requireHttpsOrigin("http://api.staging.example/", "API")).toThrow("HTTPS");
    expect(() => requireHttpsOrigin("https://user:secret@api.staging.example/", "API")).toThrow("without embedded credentials");
  });
});
