import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260810000100_cw004fd3b1_retry_authorization_foundation/migration.sql", import.meta.url)), "utf8");
const statements = sql.split(/;\s*(?:\r?\n|$)/u).map((value) => value.trim()).filter((value) => value.startsWith('INSERT INTO "permission"') || value.startsWith('INSERT INTO "role_permission"'));
const keys = ["commerce-execution-retry:view", "commerce-execution-retry:record", "commerce-execution-retry:review"];

describe("CW-004F-D3B1 retry permission snapshot", () => {
  let prisma: PrismaClient; const organizations: string[] = [];
  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });
  it("registers three dedicated permissions", async () => { const rows = await prisma.permission.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } }); expect(rows).toHaveLength(3); expect(rows.every(({ description }) => (description?.length ?? 0) > 60)).toBe(true); });
  it("snapshots only governance:manage and excludes execution and reconciliation roles", async () => { const organization = await prisma.organization.create({ data: { name: `CW-004F-D3B1 permissions ${randomUUID()}` } }); organizations.push(organization.id); const role = (key: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${key}-${randomUUID()}`, name: key }, select: { id: true } }); const [governor,order,dispatch,queue,runtime,config,reconcileRecord,reconcileResolve] = await Promise.all([role("governor"),role("order"),role("dispatch"),role("queue"),role("runtime"),role("config"),role("reconcile-record"),role("reconcile-resolve")]); await prisma.rolePermission.createMany({ data: [{ organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" },{ organizationId: organization.id, roleId: order.id, permissionKey: "commerce-order:manage" },{ organizationId: organization.id, roleId: dispatch.id, permissionKey: "commerce-dispatch:manage" },{ organizationId: organization.id, roleId: queue.id, permissionKey: "commerce-dispatch:queue" },{ organizationId: organization.id, roleId: runtime.id, permissionKey: "commerce-execution-runtime:execute" },{ organizationId: organization.id, roleId: config.id, permissionKey: "commerce-execution-config:manage" },{ organizationId: organization.id, roleId: reconcileRecord.id, permissionKey: "commerce-execution-reconciliation:record" },{ organizationId: organization.id, roleId: reconcileResolve.id, permissionKey: "commerce-execution-reconciliation:resolve" }] }); expect(statements).toHaveLength(2); for (const statement of statements) await prisma.$executeRawUnsafe(statement); for (const statement of statements) await prisma.$executeRawUnsafe(statement); const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: { in: keys } } }); const forRole = (id: string): string[] => grants.filter(({ roleId }) => roleId === id).map(({ permissionKey }) => permissionKey).sort(); expect(forRole(governor.id)).toEqual(keys.slice().sort()); for (const denied of [order,dispatch,queue,runtime,config,reconcileRecord,reconcileResolve]) expect(forRole(denied.id)).toEqual([]); });
});
