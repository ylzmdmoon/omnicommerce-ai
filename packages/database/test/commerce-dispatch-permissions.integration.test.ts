import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260806000100_cw004fd_dispatch_queue_foundation/migration.sql", import.meta.url)), "utf8");
const statements = sql.split(/;\s*(?:\r?\n|$)/u).map((value) => value.trim()).filter((value) => value.startsWith('INSERT INTO "permission"') || value.startsWith('INSERT INTO "role_permission"'));
const keys = ["commerce-dispatch:view", "commerce-dispatch:manage", "commerce-dispatch:review", "commerce-dispatch:queue"];

describe("CW-004F-D1 Dispatch permission snapshot", () => {
  let prisma: PrismaClient; const organizations: string[] = [];
  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });

  it("registers four dedicated permissions with locked descriptions", async () => {
    const rows = await prisma.permission.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } }); expect(rows).toHaveLength(4); expect(rows.every(({ description }) => (description?.length ?? 0) > 20)).toBe(true);
  });

  it("takes an idempotent conservative snapshot and grants Queue only to governance managers", async () => {
    const organization = await prisma.organization.create({ data: { name: `CW-004F-D1 permissions ${randomUUID()}` } }); organizations.push(organization.id); const role = (key: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${key}-${randomUUID()}`, name: key }, select: { id: true } }); const [viewer, manager, orderReviewer, adapterReviewer, completeReviewer, governor, control] = await Promise.all([role("viewer"), role("manager"), role("order-reviewer"), role("adapter-reviewer"), role("complete-reviewer"), role("governor"), role("control")]);
    await prisma.rolePermission.createMany({ data: [{ organizationId: organization.id, roleId: viewer.id, permissionKey: "commerce-order:view" }, { organizationId: organization.id, roleId: manager.id, permissionKey: "commerce-order:manage" }, { organizationId: organization.id, roleId: orderReviewer.id, permissionKey: "commerce-order:review" }, { organizationId: organization.id, roleId: adapterReviewer.id, permissionKey: "commerce-adapter:review" }, { organizationId: organization.id, roleId: completeReviewer.id, permissionKey: "commerce-order:review" }, { organizationId: organization.id, roleId: completeReviewer.id, permissionKey: "commerce-adapter:review" }, { organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" }] });
    expect(statements).toHaveLength(5); for (const statement of statements) await prisma.$executeRawUnsafe(statement); for (const statement of statements) await prisma.$executeRawUnsafe(statement); const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: { in: keys } } }); const forRole = (id: string): string[] => grants.filter(({ roleId }) => roleId === id).map(({ permissionKey }) => permissionKey).sort();
    expect(forRole(viewer.id)).toEqual(["commerce-dispatch:view"]); expect(forRole(manager.id)).toEqual(["commerce-dispatch:manage", "commerce-dispatch:view"]); expect(forRole(orderReviewer.id)).toEqual([]); expect(forRole(adapterReviewer.id)).toEqual([]); expect(forRole(completeReviewer.id)).toEqual(["commerce-dispatch:review", "commerce-dispatch:view"]); expect(forRole(governor.id)).toEqual(keys.slice().sort()); expect(forRole(manager.id)).not.toContain("commerce-dispatch:queue"); expect(forRole(control.id)).toEqual([]);
  });
});
