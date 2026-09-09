import { Prisma, type PrismaClient } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  bootstrapReferenceData,
  CW005A_REFERENCE_TRANSACTION_MAX_WAIT_MS,
  CW005A_REFERENCE_TRANSACTION_TIMEOUT_MS,
  loadBootstrapReferenceDataConfig,
  type BootstrapReferenceDataConfig
} from "./bootstrap-reference-data.js";

interface CountryRow {
  id: string;
  alpha2: string;
  alpha3: string;
  numericCode: string;
  name: string;
  status: "ACTIVE" | "INACTIVE";
  officialName?: string | null;
}

const CONFIG: BootstrapReferenceDataConfig = {
  databaseUrl: "postgresql://staging.invalid/cw005a",
  expectedDatabaseName: "cw005a",
  organizationKey: "reference",
  countryAlpha2: "CN",
  countryAlpha3: "CHN",
  countryNumericCode: "156",
  countryName: "China"
};

const ENVIRONMENT: NodeJS.ProcessEnv = {
  CW005A_ENVIRONMENT: "staging",
  CW005A_BOOTSTRAP_DATABASE_URL: "postgresql://staging.invalid/cw005a",
  CW005A_EXPECTED_DATABASE_NAME: "cw005a",
  CW005A_ORGANIZATION_KEY: "reference",
  CW005A_COUNTRY_ALPHA2: "CN",
  CW005A_COUNTRY_ALPHA3: "CHN",
  CW005A_COUNTRY_NUMERIC_CODE: "156",
  CW005A_COUNTRY_NAME: "China"
};

function row(overrides: Partial<CountryRow> = {}): CountryRow {
  return {
    id: "00000000-0000-5000-8000-000000000156",
    alpha2: "CN",
    alpha3: "CHN",
    numericCode: "156",
    name: "China",
    status: "ACTIVE",
    ...overrides
  };
}

class ReferencePrismaDouble {
  readonly rows: CountryRow[];
  createCount = 0;
  transactionCount = 0;
  transactionOptions: unknown;
  connectedDatabaseName = CONFIG.expectedDatabaseName;
  createError: Error | null = null;

  constructor(rows: CountryRow[] = []) {
    this.rows = rows;
  }

  readonly $queryRaw = (): Promise<Array<{ databaseName: string }>> => Promise.resolve([{ databaseName: this.connectedDatabaseName }]);

  readonly $transaction = <T>(callback: (tx: unknown) => Promise<T>, options: unknown): Promise<T> => {
    this.transactionCount += 1;
    this.transactionOptions = options;
    const country = {
      findMany: (): Promise<CountryRow[]> => Promise.resolve(this.rows.filter((countryRow) =>
        countryRow.alpha2 === CONFIG.countryAlpha2
        || countryRow.alpha3 === CONFIG.countryAlpha3
        || countryRow.numericCode === CONFIG.countryNumericCode
      )),
      create: ({ data }: { data: Omit<CountryRow, "id"> }): Promise<CountryRow> => {
        this.createCount += 1;
        if (this.createError !== null) return Promise.reject(this.createError);
        const created = row(data);
        this.rows.push(created);
        return Promise.resolve(created);
      }
    };
    return callback({ country });
  };
}

function prismaDouble(rows: CountryRow[] = []): { double: ReferencePrismaDouble; prisma: PrismaClient } {
  const double = new ReferencePrismaDouble(rows);
  return { double, prisma: double as unknown as PrismaClient };
}

describe("CW-005A-P3 staging Country reference bootstrap", () => {
  it("creates the exact ACTIVE Country when no natural key is owned", async () => {
    const { double, prisma } = prismaDouble();

    await expect(bootstrapReferenceData(prisma, CONFIG)).resolves.toEqual({ ...row(), action: "CREATED" });
    expect(double.createCount).toBe(1);
    expect(double.transactionOptions).toEqual({
      isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      maxWait: 5_000,
      timeout: 10_000
    });
    expect(CW005A_REFERENCE_TRANSACTION_MAX_WAIT_MS).toBe(5_000);
    expect(CW005A_REFERENCE_TRANSACTION_TIMEOUT_MS).toBe(10_000);
  });

  it("returns EXISTING_EXACT without modifying an exact row or its optional metadata", async () => {
    const existing = row({ officialName: "People's Republic of China" });
    const { double, prisma } = prismaDouble([existing]);

    await expect(bootstrapReferenceData(prisma, CONFIG)).resolves.toEqual({
      id: existing.id,
      alpha2: "CN",
      alpha3: "CHN",
      numericCode: "156",
      name: "China",
      status: "ACTIVE",
      action: "EXISTING_EXACT"
    });
    expect(double.createCount).toBe(0);
    expect(existing.officialName).toBe("People's Republic of China");
  });

  it("fails closed when alpha2 owns conflicting metadata", async () => {
    const { double, prisma } = prismaDouble([row({ alpha3: "CHX" })]);
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("conflicts");
    expect(double.createCount).toBe(0);
  });

  it("fails closed when alpha3 is owned by another Country", async () => {
    const { double, prisma } = prismaDouble([row({ alpha2: "ZZ" })]);
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("conflicts");
    expect(double.createCount).toBe(0);
  });

  it("fails closed when numericCode is owned by another Country", async () => {
    const { double, prisma } = prismaDouble([row({ alpha2: "ZZ", alpha3: "ZZZ" })]);
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("conflicts");
    expect(double.createCount).toBe(0);
  });

  it("fails closed when configured natural keys are split across conflicting Countries", async () => {
    const { double, prisma } = prismaDouble([
      row({ alpha3: "CNA", numericCode: "001" }),
      row({ id: "00000000-0000-5000-8000-000000000157", alpha2: "ZZ" })
    ]);
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("conflicts");
    expect(double.createCount).toBe(0);
  });

  it("fails closed when exact natural keys belong to an INACTIVE Country", async () => {
    const { double, prisma } = prismaDouble([row({ status: "INACTIVE" })]);
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("conflicts");
    expect(double.createCount).toBe(0);
  });

  it("fails closed before opening a transaction when the connected database identity differs", async () => {
    const { double, prisma } = prismaDouble();
    double.connectedDatabaseName = "not_cw005a";
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("does not match");
    expect(double.transactionCount).toBe(0);
  });

  it("maps a concurrent unique-key create race to one safe conflict without retry", async () => {
    const { double, prisma } = prismaDouble();
    double.createError = new Prisma.PrismaClientKnownRequestError("synthetic unique race", {
      code: "P2002",
      clientVersion: "6.12.0"
    });
    await expect(bootstrapReferenceData(prisma, CONFIG)).rejects.toThrow("conflicts");
    expect(double.transactionCount).toBe(1);
    expect(double.createCount).toBe(1);
  });

  it.each([
    ["alpha2", { CW005A_COUNTRY_ALPHA2: "C1" }],
    ["alpha3", { CW005A_COUNTRY_ALPHA3: "C12" }],
    ["numericCode", { CW005A_COUNTRY_NUMERIC_CODE: "15A" }],
    ["empty name", { CW005A_COUNTRY_NAME: "　 " }],
    ["oversized name", { CW005A_COUNTRY_NAME: "C".repeat(201) }]
  ])("rejects invalid %s configuration", (_label, override) => {
    expect(() => loadBootstrapReferenceDataConfig({ ...ENVIRONMENT, ...override })).toThrow();
  });

  it("normalizes the complete explicit Country configuration", () => {
    expect(loadBootstrapReferenceDataConfig({
      ...ENVIRONMENT,
      CW005A_COUNTRY_ALPHA2: " ｃｎ ",
      CW005A_COUNTRY_ALPHA3: " ｃｈｎ ",
      CW005A_COUNTRY_NAME: " Ｃｈｉｎａ "
    })).toMatchObject({
      countryAlpha2: "CN",
      countryAlpha3: "CHN",
      countryNumericCode: "156",
      countryName: "China"
    });
  });
});
