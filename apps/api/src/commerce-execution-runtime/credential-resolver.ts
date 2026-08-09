const MACHINE_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;
const ENVIRONMENT_KEY_PATTERN = /^[A-Z][A-Z0-9_]{0,127}$/u;

export interface ExecutionCredentialResolver { resolve(alias: string): Promise<string> }
export class CredentialResolverError extends Error { constructor(readonly code: "CREDENTIAL_BINDING_INVALID" | "CREDENTIAL_NOT_FOUND", message: string) { super(message); this.name = "CredentialResolverError"; } }

export class EnvironmentCredentialResolver implements ExecutionCredentialResolver {
  constructor(private readonly environment: NodeJS.ProcessEnv = process.env) {}
  resolve(alias: string): Promise<string> {
    try {
      if (!MACHINE_KEY_PATTERN.test(alias)) throw new CredentialResolverError("CREDENTIAL_BINDING_INVALID", "Credential alias is invalid.");
      const raw = this.environment.COMMERCE_EXECUTION_CREDENTIAL_BINDINGS_JSON;
      if (raw === undefined) throw new CredentialResolverError("CREDENTIAL_BINDING_INVALID", "Credential bindings are unavailable.");
      let parsed: unknown; try { parsed = JSON.parse(raw); } catch { throw new CredentialResolverError("CREDENTIAL_BINDING_INVALID", "Credential bindings are invalid."); }
      if (parsed === null || Array.isArray(parsed) || typeof parsed !== "object") throw new CredentialResolverError("CREDENTIAL_BINDING_INVALID", "Credential bindings are invalid.");
      const bindings = parsed as Record<string, unknown>;
      if (Object.entries(bindings).some(([key, value]) => !MACHINE_KEY_PATTERN.test(key) || typeof value !== "string" || !ENVIRONMENT_KEY_PATTERN.test(value))) throw new CredentialResolverError("CREDENTIAL_BINDING_INVALID", "Credential bindings are invalid.");
      const environmentKey = bindings[alias];
      if (typeof environmentKey !== "string") throw new CredentialResolverError("CREDENTIAL_NOT_FOUND", "The configured credential was not found.");
      const secret = this.environment[environmentKey];
      if (secret === undefined || Buffer.byteLength(secret, "utf8") < 1 || Buffer.byteLength(secret, "utf8") > 8192 || /[\r\n\0]/u.test(secret)) throw new CredentialResolverError("CREDENTIAL_NOT_FOUND", "The configured credential was not found.");
      return Promise.resolve(secret);
    } catch (error: unknown) {
      return Promise.reject(error instanceof Error ? error : new CredentialResolverError("CREDENTIAL_BINDING_INVALID", "Credential bindings are invalid."));
    }
  }
}
