import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260808000100_cw004fd2a_execution_profile_foundation/migration.sql", import.meta.url)), "utf8");
const statements = sql.split(/;\s*(?:\r?\n|$)/u).map((value) => value.trim()).filter((value) => value.startsWith('INSERT INTO "permission"') || value.startsWith('INSERT INTO "role_permission"'));
const keys = ["commerce-execution-config:view", "commerce-execution-config:manage", "commerce-execution-config:review"];

describe("CW-004F-D2A Execution Profile permission snapshot", () => {
  let prisma: PrismaClient;
  const organizations: string[] = [];

  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });

  it("registers three dedicated permissions with locked descriptions", async () => {
    const rows = await prisma.permission.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } });
    expect(rows).toHaveLength(3);
    expect(rows.every(({ description }) => (description?.length ?? 0) > 30)).toBe(true);
  });

  it("takes an idempotent conservative snapshot only from governance managers", async () => {
    const organization = await prisma.organization.create({ data: { name: `CW-004F-D2A permissions ${randomUUID()}` } });
    organizations.push(organization.id);
    const role = (key: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${key}-${randomUUID()}`, name: key }, select: { id: true } });
    const [viewer, manager, reviewer, queueOperator, governor, control] = await Promise.all([role("viewer"), role("manager"), role("reviewer"), role("queue-operator"), role("governor"), role("control")]);
    await prisma.rolePermission.createMany({ data: [
      { organizationId: organization.id, roleId: viewer.id, permissionKey: "commerce-dispatch:view" },
      { organizationId: organization.id, roleId: manager.id, permissionKey: "commerce-dispatch:manage" },
      { organizationId: organization.id, roleId: reviewer.id, permissionKey: "commerce-dispatch:review" },
      { organizationId: organization.id, roleId: queueOperator.id, permissionKey: "commerce-dispatch:queue" },
      { organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" }
    ] });
    expect(statements).toHaveLength(2);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: { in: keys } } });
    const forRole = (id: string): string[] => grants.filter(({ roleId }) => roleId === id).map(({ permissionKey }) => permissionKey).sort();
    expect(forRole(governor.id)).toEqual(keys.slice().sort());
    expect(forRole(viewer.id)).toEqual([]);
    expect(forRole(manager.id)).toEqual([]);
    expect(forRole(reviewer.id)).toEqual([]);
    expect(forRole(queueOperator.id)).toEqual([]);
    expect(forRole(control.id)).toEqual([]);
  });
});
