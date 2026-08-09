import { describe, expect, it } from "vitest";

import { EnvironmentCredentialResolver } from "./credential-resolver.js";

describe("CW-004F-D2B environment credential resolver", () => {
  it("resolves an alias through a strict environment variable binding", async () => { const resolver = new EnvironmentCredentialResolver({ COMMERCE_EXECUTION_CREDENTIAL_BINDINGS_JSON: '{"erp-primary-bearer":"ERP_PRIMARY_BEARER_TOKEN"}', ERP_PRIMARY_BEARER_TOKEN: "opaque-secret" }); await expect(resolver.resolve("erp-primary-bearer")).resolves.toBe("opaque-secret"); });
  it("fails without a binding or secret without disclosing names or values", async () => { await expect(new EnvironmentCredentialResolver({ COMMERCE_EXECUTION_CREDENTIAL_BINDINGS_JSON: "{}" }).resolve("erp-primary-bearer")).rejects.toMatchObject({ code: "CREDENTIAL_NOT_FOUND", message: "The configured credential was not found." }); });
  it("rejects malformed bindings and CR/LF/NUL secrets", async () => { await expect(new EnvironmentCredentialResolver({ COMMERCE_EXECUTION_CREDENTIAL_BINDINGS_JSON: '{"bad alias":"lowercase"}' }).resolve("erp-primary-bearer")).rejects.toMatchObject({ code: "CREDENTIAL_BINDING_INVALID" }); for (const secret of ["a\rb", "a\nb", "a\0b"]) await expect(new EnvironmentCredentialResolver({ COMMERCE_EXECUTION_CREDENTIAL_BINDINGS_JSON: '{"erp-primary-bearer":"ERP_TOKEN"}', ERP_TOKEN: secret }).resolve("erp-primary-bearer")).rejects.toMatchObject({ code: "CREDENTIAL_NOT_FOUND" }); });
});
