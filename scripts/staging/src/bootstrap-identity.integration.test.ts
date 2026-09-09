import { PrismaClient } from "@prisma/client";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { bootstrapIdentity, type BootstrapIdentityConfig } from "./bootstrap-identity.js";
import { bootstrapReferenceData, type BootstrapReferenceDataConfig } from "./bootstrap-reference-data.js";
import { CW005A_E2E_PERMISSIONS } from "./permissions.js";
import { seedCommercePrerequisite } from "./seed-commerce-source.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

describe("CW-005A staging Identity bootstrap", () => {
  let database: TemporaryPostgresDatabase;
  let prisma: PrismaClient;
  let config: BootstrapIdentityConfig;
  let referenceConfig: BootstrapReferenceDataConfig;

  beforeAll(async () => {
    database = await createTemporaryPostgresDatabase({
      prefix: "cw005aboot",
      ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl })
    });
    prisma = new PrismaClient({ datasourceUrl: database.databaseUrl });
    await prisma.$connect();
    const expectedDatabaseName = decodeURIComponent(new URL(database.databaseUrl).pathname.slice(1));
    config = {
      databaseUrl: database.databaseUrl,
      expectedDatabaseName,
      organizationKey: "integration",
      organizationName: "CW005A Integration Staging",
      userEmail: "cw005a.integration@example.invalid",
      userDisplayName: "CW005A Integration Operator",
      userPassword: "synthetic-bootstrap-password-123",
      roleKey: "cw005a.integration.operator",
      roleName: "CW005A Integration Operator"
    };
    referenceConfig = {
      databaseUrl: database.databaseUrl,
      expectedDatabaseName,
      organizationKey: config.organizationKey,
      countryAlpha2: "XZ",
      countryAlpha3: "XXZ",
      countryNumericCode: "992",
      countryName: "CW005A Synthetic Test Country"
    };
  }, 120_000);

  afterAll(async () => {
    await prisma?.$disconnect();
    await database?.drop();
  }, 120_000);

  it("creates once, replays idempotently and grants the exact E2E permission set", async () => {
    const first = await bootstrapIdentity(prisma, config);
    const second = await bootstrapIdentity(prisma, config);
    expect(second).toEqual(first);
    expect(await prisma.organization.count({ where: { legalName: `cw005a:${config.organizationKey}` } })).toBe(1);
    expect(await prisma.userAccount.count({ where: { emailNormalized: config.userEmail } })).toBe(1);
    expect(await prisma.organizationMember.count({ where: { organizationId: first.organizationId, userId: first.userId } })).toBe(1);
    expect(await prisma.role.count({ where: { organizationId: first.organizationId, key: config.roleKey } })).toBe(1);
    const bindings = await prisma.rolePermission.findMany({ where: { organizationId: first.organizationId, roleId: first.roleId }, orderBy: { permissionKey: "asc" } });
    expect(bindings.map(({ permissionKey }) => permissionKey)).toEqual([...CW005A_E2E_PERMISSIONS].sort());
    expect(JSON.stringify(first)).not.toContain(config.userPassword);
    expect(JSON.stringify(first)).not.toContain("passwordHash");
  });

  it("fails closed when the connected database identity differs", async () => {
    await expect(bootstrapIdentity(prisma, { ...config, expectedDatabaseName: "not_the_connected_database" })).rejects.toThrow("does not match");
  });

  it("creates and replays the synthetic ACCEPTED Learning only through accepted command functions", async () => {
    const firstIdentity = await bootstrapIdentity(prisma, config);
    const identity = await bootstrapIdentity(prisma, config);
    expect(identity).toEqual(firstIdentity);
    const firstReference = await bootstrapReferenceData(prisma, referenceConfig);
    const secondReference = await bootstrapReferenceData(prisma, referenceConfig);
    expect(firstReference).toMatchObject({
      alpha2: "XZ",
      alpha3: "XXZ",
      numericCode: "992",
      name: "CW005A Synthetic Test Country",
      status: "ACTIVE",
      action: "CREATED"
    });
    expect(secondReference).toEqual({ ...firstReference, action: "EXISTING_EXACT" });
    expect(await prisma.country.count()).toBe(1);
    expect(await prisma.country.findUniqueOrThrow({ where: { alpha2: "XZ" } })).toMatchObject({
      id: firstReference.id,
      alpha2: "XZ",
      alpha3: "XXZ",
      numericCode: "992",
      name: "CW005A Synthetic Test Country",
      status: "ACTIVE"
    });
    const seedConfig = {
      databaseUrl: database.databaseUrl,
      expectedDatabaseName: config.expectedDatabaseName,
      organizationKey: config.organizationKey,
      runId: "integration-001",
      countryAlpha2: referenceConfig.countryAlpha2,
      userEmail: config.userEmail
    };
    const first = await seedCommercePrerequisite(prisma, seedConfig);
    const second = await seedCommercePrerequisite(prisma, seedConfig);
    expect(second).toEqual(first);
    expect(first).toMatchObject({
      organizationId: identity.organizationId,
      memberId: identity.memberId,
      learningStatus: "ACCEPTED",
      source: "ACCEPTED_DATABASE_COMMAND_LAYER"
    });
    expect(await prisma.experimentLearning.count({ where: { organizationId: identity.organizationId, id: first.learningId } })).toBe(1);
    expect((await prisma.experimentLearning.findUniqueOrThrow({ where: { id: first.learningId } })).status).toBe("ACCEPTED");
  });
});
