import { Prisma, PrismaClient } from "@prisma/client";

import { requireStagingDatabaseIdentity } from "./staging-environment.js";

export const CW005A_REFERENCE_TRANSACTION_MAX_WAIT_MS = 5_000;
export const CW005A_REFERENCE_TRANSACTION_TIMEOUT_MS = 10_000;

const COUNTRY_NAME_MAX_LENGTH = 200;
const ALPHA2_PATTERN = /^[A-Z]{2}$/u;
const ALPHA3_PATTERN = /^[A-Z]{3}$/u;
const NUMERIC_CODE_PATTERN = /^[0-9]{3}$/u;
const CONTROL_CHARACTER_PATTERN = /\p{Cc}/u;

export interface BootstrapReferenceDataConfig {
  databaseUrl: string;
  expectedDatabaseName: string;
  organizationKey: string;
  countryAlpha2: string;
  countryAlpha3: string;
  countryNumericCode: string;
  countryName: string;
}

export interface BootstrapReferenceDataResult {
  id: string;
  alpha2: string;
  alpha3: string;
  numericCode: string;
  name: string;
  status: "ACTIVE";
  action: "CREATED" | "EXISTING_EXACT";
}

export class StagingReferenceDataConflictError extends Error {
  constructor() {
    super("Configured staging Country reference data conflicts with existing global reference data; bootstrap is fail-closed.");
    this.name = "StagingReferenceDataConflictError";
  }
}

function requiredNormalized(environment: NodeJS.ProcessEnv, key: string): string {
  const value = environment[key];
  if (value === undefined) throw new Error(`${key} is required.`);
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length === 0) throw new Error(`${key} is required.`);
  return normalized;
}

export function loadBootstrapReferenceDataConfig(
  environment: NodeJS.ProcessEnv = process.env
): BootstrapReferenceDataConfig {
  const identity = requireStagingDatabaseIdentity(environment);
  const countryAlpha2 = requiredNormalized(environment, "CW005A_COUNTRY_ALPHA2").toUpperCase();
  const countryAlpha3 = requiredNormalized(environment, "CW005A_COUNTRY_ALPHA3").toUpperCase();
  const countryNumericCode = requiredNormalized(environment, "CW005A_COUNTRY_NUMERIC_CODE");
  const countryName = requiredNormalized(environment, "CW005A_COUNTRY_NAME");
  if (!ALPHA2_PATTERN.test(countryAlpha2)) {
    throw new Error("CW005A_COUNTRY_ALPHA2 must contain exactly two ASCII uppercase letters.");
  }
  if (!ALPHA3_PATTERN.test(countryAlpha3)) {
    throw new Error("CW005A_COUNTRY_ALPHA3 must contain exactly three ASCII uppercase letters.");
  }
  if (!NUMERIC_CODE_PATTERN.test(countryNumericCode)) {
    throw new Error("CW005A_COUNTRY_NUMERIC_CODE must contain exactly three ASCII digits.");
  }
  if (countryName.length > COUNTRY_NAME_MAX_LENGTH || CONTROL_CHARACTER_PATTERN.test(countryName)) {
    throw new Error(`CW005A_COUNTRY_NAME must contain 1-${COUNTRY_NAME_MAX_LENGTH} normalized characters without control characters.`);
  }
  return {
    ...identity,
    countryAlpha2,
    countryAlpha3,
    countryNumericCode,
    countryName
  };
}

function result(
  country: { id: string; alpha2: string; alpha3: string; numericCode: string; name: string; status: string },
  action: BootstrapReferenceDataResult["action"]
): BootstrapReferenceDataResult {
  if (country.status !== "ACTIVE") throw new StagingReferenceDataConflictError();
  return {
    id: country.id,
    alpha2: country.alpha2,
    alpha3: country.alpha3,
    numericCode: country.numericCode,
    name: country.name,
    status: "ACTIVE",
    action
  };
}

function isConcurrentReferenceConflict(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && (error.code === "P2002" || error.code === "P2034");
}

export async function bootstrapReferenceData(
  prisma: PrismaClient,
  config: BootstrapReferenceDataConfig
): Promise<BootstrapReferenceDataResult> {
  const identity = await prisma.$queryRaw<Array<{ databaseName: string }>>(
    Prisma.sql`SELECT current_database() AS "databaseName"`
  );
  if (identity[0]?.databaseName !== config.expectedDatabaseName) {
    throw new Error("Connected database identity does not match CW005A_EXPECTED_DATABASE_NAME.");
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const countries = await tx.country.findMany({
        where: {
          OR: [
            { alpha2: config.countryAlpha2 },
            { alpha3: config.countryAlpha3 },
            { numericCode: config.countryNumericCode }
          ]
        },
        select: { id: true, alpha2: true, alpha3: true, numericCode: true, name: true, status: true }
      });
      if (countries.length === 0) {
        const created = await tx.country.create({
          data: {
            alpha2: config.countryAlpha2,
            alpha3: config.countryAlpha3,
            numericCode: config.countryNumericCode,
            name: config.countryName,
            status: "ACTIVE"
          },
          select: { id: true, alpha2: true, alpha3: true, numericCode: true, name: true, status: true }
        });
        return result(created, "CREATED");
      }
      if (countries.length !== 1) throw new StagingReferenceDataConflictError();
      const existing = countries[0];
      if (
        existing === undefined
        || existing.alpha2 !== config.countryAlpha2
        || existing.alpha3 !== config.countryAlpha3
        || existing.numericCode !== config.countryNumericCode
        || existing.name !== config.countryName
        || existing.status !== "ACTIVE"
      ) {
        throw new StagingReferenceDataConflictError();
      }
      return result(existing, "EXISTING_EXACT");
    }, {
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: CW005A_REFERENCE_TRANSACTION_MAX_WAIT_MS,
      timeout: CW005A_REFERENCE_TRANSACTION_TIMEOUT_MS
    });
  } catch (error) {
    if (error instanceof StagingReferenceDataConflictError) throw error;
    if (isConcurrentReferenceConflict(error)) throw new StagingReferenceDataConflictError();
    throw error;
  }
}

async function main(): Promise<void> {
  const config = loadBootstrapReferenceDataConfig();
  const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
  try {
    await prisma.$connect();
    process.stdout.write(`${JSON.stringify(await bootstrapReferenceData(prisma, config))}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.endsWith("bootstrap-reference-data.ts") === true) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : "Unknown reference bootstrap failure" })}\n`);
    process.exitCode = 1;
  });
}
