import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const migrationSql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260802000300_cw004e_commerce_adapter_boundary/migration.sql", import.meta.url)), "utf8");
const permissionStatements = migrationSql.split(/;\s*(?:\r?\n|$)/u).map((statement) => statement.trim()).filter((statement) => statement.startsWith("INSERT INTO \"permission\"") || statement.startsWith("INSERT INTO \"role_permission\""));
const permissionKeys = ["commerce-intent:view", "commerce-intent:manage", "commerce-intent:review", "commerce-adapter:view", "commerce-adapter:manage", "commerce-adapter:review"];

describe("CW-004E-E Commerce permission snapshot", () => {
  let prisma: PrismaClient; const organizations: string[] = [];
  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });

  it("registers the six dedicated permissions", async () => { const permissions = await prisma.permission.findMany({ where: { key: { in: permissionKeys } } }); expect(permissions).toHaveLength(6); expect(permissions.every(({ description }) => (description?.length ?? 0) > 10)).toBe(true); });
  it("applies the legacy snapshot once, only to matching roles, without duplicates", async () => {
    const organization = await prisma.organization.create({ data: { name: `CW-004E-E permissions ${randomUUID()}` } }); organizations.push(organization.id);
    const role = async (key: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${key}-${randomUUID()}`, name: key }, select: { id: true } });
    const [viewer, manager, reviewer, governor, control] = await Promise.all([role("viewer"), role("manager"), role("reviewer"), role("governor"), role("control")]);
    await prisma.rolePermission.createMany({ data: [{ organizationId: organization.id, roleId: viewer.id, permissionKey: "experiment:view" }, { organizationId: organization.id, roleId: manager.id, permissionKey: "experiment:manage" }, { organizationId: organization.id, roleId: reviewer.id, permissionKey: "experiment:review" }, { organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" }] });
    expect(permissionStatements).toHaveLength(5); for (const statement of permissionStatements) await prisma.$executeRawUnsafe(statement); for (const statement of permissionStatements) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: { in: permissionKeys } } });
    expect(grants.filter(({ roleId }) => roleId === viewer.id).map(({ permissionKey }) => permissionKey).sort()).toEqual(["commerce-adapter:view", "commerce-intent:view"]);
    expect(grants.filter(({ roleId }) => roleId === manager.id)).toHaveLength(4); expect(grants.filter(({ roleId }) => roleId === reviewer.id)).toHaveLength(4); expect(grants.filter(({ roleId }) => roleId === governor.id)).toHaveLength(6); expect(grants.some(({ roleId }) => roleId === control.id)).toBe(false);
    const duplicates = await prisma.$queryRaw<Array<{ count: bigint }>>`SELECT COUNT(*) count FROM role_permission WHERE organization_id = ${organization.id}::uuid AND permission_key = ANY(${permissionKeys}) GROUP BY role_id, permission_key HAVING COUNT(*) > 1`; expect(duplicates).toEqual([]);
  });
});
