import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const migrationSql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260803000100_cw004f_catalog_offer_foundation/migration.sql", import.meta.url)), "utf8");
const permissionStatements = migrationSql.split(/;\s*(?:\r?\n|$)/u).map((statement) => statement.trim()).filter((statement) => statement.startsWith("INSERT INTO \"permission\"") || statement.startsWith("INSERT INTO \"role_permission\""));
const permissionKeys = ["commerce-catalog:view", "commerce-catalog:manage", "commerce-catalog:review", "commerce-offer:view", "commerce-offer:manage", "commerce-offer:review"];

describe("CW-004F-A Commercial permission snapshot", () => {
  let prisma: PrismaClient; const organizations: string[] = [];
  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });

  it("registers the six dedicated permissions with stable descriptions", async () => { const permissions = await prisma.permission.findMany({ where: { key: { in: permissionKeys } } }); expect(permissions).toHaveLength(6); expect(permissions.every(({ description }) => (description?.length ?? 0) > 20)).toBe(true); });
  it("applies the one-time legacy snapshot only to matching roles and remains idempotent", async () => {
    const organization = await prisma.organization.create({ data: { name: `CW-004F-A permissions ${randomUUID()}` } }); organizations.push(organization.id);
    const role = async (key: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${key}-${randomUUID()}`, name: key }, select: { id: true } });
    const [intentViewer, intentManager, intentReviewer, adapterViewer, adapterManager, adapterReviewer, governor, control] = await Promise.all([role("intent-viewer"), role("intent-manager"), role("intent-reviewer"), role("adapter-viewer"), role("adapter-manager"), role("adapter-reviewer"), role("governor"), role("control")]);
    await prisma.rolePermission.createMany({ data: [{ organizationId: organization.id, roleId: intentViewer.id, permissionKey: "commerce-intent:view" }, { organizationId: organization.id, roleId: intentManager.id, permissionKey: "commerce-intent:manage" }, { organizationId: organization.id, roleId: intentReviewer.id, permissionKey: "commerce-intent:review" }, { organizationId: organization.id, roleId: adapterViewer.id, permissionKey: "commerce-adapter:view" }, { organizationId: organization.id, roleId: adapterManager.id, permissionKey: "commerce-adapter:manage" }, { organizationId: organization.id, roleId: adapterReviewer.id, permissionKey: "commerce-adapter:review" }, { organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" }] });
    expect(permissionStatements).toHaveLength(8); for (const statement of permissionStatements) await prisma.$executeRawUnsafe(statement); for (const statement of permissionStatements) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: { in: permissionKeys } } }); const keys = (roleId: string): string[] => grants.filter((grant) => grant.roleId === roleId).map(({ permissionKey }) => permissionKey).sort();
    expect(keys(intentViewer.id)).toEqual(["commerce-catalog:view"]); expect(keys(intentManager.id)).toEqual(["commerce-catalog:manage", "commerce-catalog:view"]); expect(keys(intentReviewer.id)).toEqual(["commerce-catalog:review", "commerce-catalog:view"]);
    expect(keys(adapterViewer.id)).toEqual(["commerce-offer:view"]); expect(keys(adapterManager.id)).toEqual(["commerce-offer:manage", "commerce-offer:view"]); expect(keys(adapterReviewer.id)).toEqual(["commerce-offer:review", "commerce-offer:view"]); expect(keys(governor.id)).toEqual(permissionKeys.slice().sort()); expect(keys(control.id)).toEqual([]);
    const duplicates = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) count FROM role_permission WHERE organization_id = ${organization.id}::uuid AND permission_key = ANY(${permissionKeys}) GROUP BY role_id, permission_key HAVING COUNT(*) > 1`; expect(duplicates).toEqual([]);
  });
});
