const MACHINE_KEY = /^[a-z][a-z0-9.-]{0,63}$/u;

export interface StagingDatabaseIdentity {
  databaseUrl: string;
  expectedDatabaseName: string;
  organizationKey: string;
}

export function databaseNameFromUrl(databaseUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(databaseUrl);
  } catch {
    throw new Error("CW005A_BOOTSTRAP_DATABASE_URL must be a valid PostgreSQL URL.");
  }
  if (parsed.protocol !== "postgresql:" && parsed.protocol !== "postgres:") {
    throw new Error("CW005A_BOOTSTRAP_DATABASE_URL must use PostgreSQL.");
  }
  const databaseName = decodeURIComponent(parsed.pathname.replace(/^\//u, ""));
  if (databaseName.length === 0 || databaseName.includes("/")) {
    throw new Error("CW005A_BOOTSTRAP_DATABASE_URL must name one explicit database.");
  }
  return databaseName;
}

function required(environment: NodeJS.ProcessEnv, key: string): string {
  const value = environment[key];
  if (value === undefined || value.trim().length === 0) throw new Error(`${key} is required.`);
  return value.trim();
}

export function requireStagingDatabaseIdentity(
  environment: NodeJS.ProcessEnv = process.env
): StagingDatabaseIdentity {
  if (environment.CW005A_ENVIRONMENT !== "staging") {
    throw new Error("CW005A_ENVIRONMENT must equal staging before any bootstrap write.");
  }
  const databaseUrl = required(environment, "CW005A_BOOTSTRAP_DATABASE_URL");
  const expectedDatabaseName = required(environment, "CW005A_EXPECTED_DATABASE_NAME");
  const actualName = databaseNameFromUrl(databaseUrl);
  if (actualName !== expectedDatabaseName) {
    throw new Error("Configured and expected staging database names do not match exactly.");
  }
  const organizationKey = required(environment, "CW005A_ORGANIZATION_KEY").normalize("NFKC").toLowerCase();
  if (!MACHINE_KEY.test(organizationKey)) {
    throw new Error("CW005A_ORGANIZATION_KEY must be a lowercase staging machine key.");
  }
  return { databaseUrl, expectedDatabaseName, organizationKey };
}

export function requireHttpsOrigin(value: string, variableName: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(value);
  } catch {
    throw new Error(`${variableName} must be a valid URL.`);
  }
  if (parsed.protocol !== "https:" || parsed.username !== "" || parsed.password !== "") {
    throw new Error(`${variableName} must be an HTTPS URL without embedded credentials.`);
  }
  if (parsed.search !== "" || parsed.hash !== "") {
    throw new Error(`${variableName} must not contain query or fragment components.`);
  }
  return parsed;
}
