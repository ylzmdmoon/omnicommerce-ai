import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import type { TenantContext } from "@omnicommerce/contracts";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import {
  PrismaClient,
  SYNTHETIC_MODEL_ID,
  withTenantTransaction
} from "../src/index.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const migrationSql = readFileSync(
  fileURLToPath(
    new URL(
      "../../../prisma/migrations/20260801000200_cw004e_ai_synthetic_execution_seed/migration.sql",
      import.meta.url
    )
  ),
  "utf8"
);
const migrationStatements = migrationSql
  .split(/;\s*(?:\r?\n|$)/u)
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0);

describe("CW-004E-A.4 Synthetic Model and execution permission migration", () => {
  let prisma: PrismaClient;
  const organizationIds: string[] = [];

  beforeAll(async () => {
    prisma = ownerUrl === undefined
      ? new PrismaClient()
      : new PrismaClient({ datasourceUrl: ownerUrl });
    await prisma.$connect();
    const model = await prisma.aIModelRegistry.findUnique({
      where: { id: SYNTHETIC_MODEL_ID }
    });
    if (
      model?.providerKey === "synthetic" &&
      model.modelKey === "deterministic-json" &&
      model.modelVersion === "1" &&
      model.displayName === "Forbidden mutation"
    ) {
      await prisma.aIModelRegistry.update({
        where: { id: SYNTHETIC_MODEL_ID },
        data: { displayName: "Deterministic Synthetic JSON Executor" }
      });
    }
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { id: { in: organizationIds } }
    });
    await prisma.$disconnect();
  });

  async function executeGlobalSeedStatements(): Promise<void> {
    for (const statement of migrationStatements.slice(0, 2)) {
      await prisma.$executeRawUnsafe(statement);
    }
  }

  async function snapshotExecutionPermission(
    organizationId: string
  ): Promise<void> {
    await prisma.$executeRaw`
      INSERT INTO "role_permission" (
        "organization_id",
        "role_id",
        "permission_key"
      )
      SELECT
        "organization_id",
        "role_id",
        'ai-governance:execute'
      FROM "role_permission"
      WHERE "permission_key" = 'ai-governance:manage'
        AND "organization_id" = ${organizationId}::uuid
      ON CONFLICT (
        "organization_id",
        "role_id",
        "permission_key"
      ) DO NOTHING
    `;
  }

  it("registers the fixed ACTIVE deterministic zero-cost model", async () => {
    const model = await prisma.aIModelRegistry.findUniqueOrThrow({
      where: { id: SYNTHETIC_MODEL_ID }
    });
    expect(model).toMatchObject({
      providerKey: "synthetic",
      modelKey: "deterministic-json",
      modelVersion: "1",
      displayName: "Deterministic Synthetic JSON Executor",
      status: "ACTIVE",
      capabilities: {
        executorType: "SYNTHETIC_STUB",
        deterministic: true,
        networkAccess: false,
        providerSdk: false,
        externalTools: false,
        costMode: "ZERO"
      }
    });
  });

  it("registers execution permission and snapshots only current manage grants", async () => {
    const permission = await prisma.permission.findUniqueOrThrow({
      where: { key: "ai-governance:execute" }
    });
    expect(permission.description).toBe(
      "Execute deterministic synthetic AI governance runs without external model or network access."
    );
    const organization = await prisma.organization.create({
      data: { name: `CW-004E-A.4 permission ${randomUUID()}` }
    });
    organizationIds.push(organization.id);
    const [manageRole, controlRole] = await Promise.all([
      prisma.role.create({
        data: {
          organizationId: organization.id,
          key: `manage-${randomUUID()}`,
          name: "Synthetic manage role"
        }
      }),
      prisma.role.create({
        data: {
          organizationId: organization.id,
          key: `control-${randomUUID()}`,
          name: "Synthetic control role"
        }
      })
    ]);
    await prisma.rolePermission.create({
      data: {
        organizationId: organization.id,
        roleId: manageRole.id,
        permissionKey: "ai-governance:manage"
      }
    });

    expect(migrationStatements).toHaveLength(3);
    expect(migrationStatements[2]).toMatch(
      /FROM\s+"role_permission"\s+WHERE\s+"permission_key"\s*=\s*'ai-governance:manage'/u
    );
    expect(migrationStatements[2]).toMatch(
      /ON\s+CONFLICT\s*\(\s*"organization_id",\s*"role_id",\s*"permission_key"\s*\)\s*DO\s+NOTHING/u
    );
    await executeGlobalSeedStatements();
    await executeGlobalSeedStatements();
    await snapshotExecutionPermission(organization.id);
    await snapshotExecutionPermission(organization.id);

    const grants = await prisma.rolePermission.findMany({
      where: {
        organizationId: organization.id,
        permissionKey: "ai-governance:execute"
      }
    });
    expect(grants).toEqual([
      expect.objectContaining({ roleId: manageRole.id })
    ]);
    expect(grants.some(({ roleId }) => roleId === controlRole.id)).toBe(false);
  });

  it("allows Tenant runtime reads but denies Model Registry mutation", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004E-A.4 model RLS ${randomUUID()}` }
    });
    organizationIds.push(organization.id);
    const tenant: TenantContext = {
      organizationId: organization.id,
      actorId: null,
      correlationId: randomUUID()
    };
    await expect(
      withTenantTransaction(prisma, tenant, (transaction) =>
        transaction.aIModelRegistry.findUnique({
          where: { id: SYNTHETIC_MODEL_ID }
        })
      )
    ).resolves.toMatchObject({ id: SYNTHETIC_MODEL_ID, status: "ACTIVE" });

    const temporaryModelId = randomUUID();
    await prisma.aIModelRegistry.create({
      data: {
        id: temporaryModelId,
        providerKey: `synthetic-test-${randomUUID()}`,
        modelKey: "permission-probe",
        modelVersion: "1",
        displayName: "Synthetic permission probe",
        capabilities: { execution: false }
      }
    });
    try {
      let updateSucceeded = false;
      await expect(
        withTenantTransaction(prisma, tenant, async (transaction) => {
          await transaction.aIModelRegistry.update({
            where: { id: SYNTHETIC_MODEL_ID },
            data: { displayName: "Forbidden mutation" }
          });
          updateSucceeded = true;
          throw new Error("ROLLBACK_RUNTIME_MODEL_UPDATE_PROBE");
        })
      ).rejects.toThrow();
      expect(updateSucceeded).toBe(false);

      let insertSucceeded = false;
      await expect(
        withTenantTransaction(prisma, tenant, async (transaction) => {
          await transaction.aIModelRegistry.create({
            data: {
              providerKey: `forbidden-${randomUUID()}`,
              modelKey: "runtime-insert",
              modelVersion: "1",
              displayName: "Forbidden runtime insert",
              capabilities: { execution: false }
            }
          });
          insertSucceeded = true;
          throw new Error("ROLLBACK_RUNTIME_MODEL_INSERT_PROBE");
        })
      ).rejects.toThrow();
      expect(insertSucceeded).toBe(false);

      let deleteSucceeded = false;
      await expect(
        withTenantTransaction(prisma, tenant, async (transaction) => {
          await transaction.aIModelRegistry.delete({
            where: { id: temporaryModelId }
          });
          deleteSucceeded = true;
          throw new Error("ROLLBACK_RUNTIME_MODEL_DELETE_PROBE");
        })
      ).rejects.toThrow();
      expect(deleteSucceeded).toBe(false);
    } finally {
      await prisma.aIModelRegistry.delete({
        where: { id: temporaryModelId }
      });
    }
    await expect(
      prisma.aIModelRegistry.findUniqueOrThrow({
        where: { id: SYNTHETIC_MODEL_ID }
      })
    ).resolves.toMatchObject({
      displayName: "Deterministic Synthetic JSON Executor"
    });
  });
});
