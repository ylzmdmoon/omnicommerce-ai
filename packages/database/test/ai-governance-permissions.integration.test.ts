import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";

import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { PrismaClient } from "../src/index.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const migrationSql = readFileSync(
  fileURLToPath(
    new URL(
      "../../../prisma/migrations/20260801000100_cw004e_ai_governance_permissions/migration.sql",
      import.meta.url
    )
  ),
  "utf8"
);
const migrationStatements = migrationSql
  .split(/;\s*(?:\r?\n|$)/u)
  .map((statement) => statement.trim())
  .filter((statement) => statement.length > 0);

const permissionDescriptions = new Map([
  [
    "ai-governance:manage",
    "Manage AI Task Definitions, Prompt Versions and submission of AI Output Candidates for review."
  ],
  [
    "ai-governance:review",
    "Accept, reject and archive AI Output Candidates."
  ]
]);

describe("CW-004E-A.3 AI Governance permission migration", () => {
  let prisma: PrismaClient;
  const organizationIds: string[] = [];

  beforeAll(() => {
    prisma =
      ownerUrl === undefined
        ? new PrismaClient()
        : new PrismaClient({ datasourceUrl: ownerUrl });
  });

  async function executePermissionMigration(): Promise<void> {
    for (const statement of migrationStatements) {
      await prisma.$executeRawUnsafe(statement);
    }
  }

  afterAll(async () => {
    await prisma.organization.deleteMany({
      where: { id: { in: organizationIds } }
    });
    await prisma.$disconnect();
  });

  it("registers both dedicated permissions with their locked descriptions", async () => {
    const permissions = await prisma.permission.findMany({
      where: { key: { in: [...permissionDescriptions.keys()] } },
      orderBy: { key: "asc" }
    });
    expect(permissions).toHaveLength(2);
    for (const permission of permissions) {
      expect(permission.description).toBe(
        permissionDescriptions.get(permission.key)
      );
    }
  });

  it("inherits only matching legacy grants and remains idempotent", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004E-A.3 permissions ${randomUUID()}` }
    });
    organizationIds.push(organization.id);
    const createRole = (suffix: string): Promise<{ id: string }> =>
      prisma.role.create({
        data: {
          organizationId: organization.id,
          key: `cw004e-a3-${suffix}-${randomUUID()}`,
          name: `CW-004E-A.3 ${suffix}`
        },
        select: { id: true }
      });
    const [manageRole, reviewRole, controlRole] = await Promise.all([
      createRole("manage"),
      createRole("review"),
      createRole("control")
    ]);
    await prisma.rolePermission.createMany({
      data: [
        {
          organizationId: organization.id,
          roleId: manageRole.id,
          permissionKey: "governance:manage"
        },
        {
          organizationId: organization.id,
          roleId: reviewRole.id,
          permissionKey: "review:decide"
        }
      ]
    });

    expect(migrationStatements).toHaveLength(3);
    await executePermissionMigration();
    await executePermissionMigration();

    const grants = await prisma.rolePermission.findMany({
      where: {
        organizationId: organization.id,
        permissionKey: {
          in: ["ai-governance:manage", "ai-governance:review"]
        }
      },
      orderBy: [{ roleId: "asc" }, { permissionKey: "asc" }]
    });
    expect(grants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          roleId: manageRole.id,
          permissionKey: "ai-governance:manage"
        }),
        expect.objectContaining({
          roleId: reviewRole.id,
          permissionKey: "ai-governance:review"
        })
      ])
    );
    expect(grants).toHaveLength(2);
    expect(grants.some((grant) => grant.roleId === controlRole.id)).toBe(false);

    const duplicateGroups = await prisma.$queryRaw<
      Array<{ roleId: string; permissionKey: string; count: bigint }>
    >`
      SELECT
        "role_id" AS "roleId",
        "permission_key" AS "permissionKey",
        COUNT(*) AS "count"
      FROM "role_permission"
      WHERE "organization_id" = ${organization.id}::uuid
        AND "permission_key" IN (
          'ai-governance:manage',
          'ai-governance:review'
        )
      GROUP BY "role_id", "permission_key"
      HAVING COUNT(*) > 1
    `;
    expect(duplicateGroups).toEqual([]);
  });
});
