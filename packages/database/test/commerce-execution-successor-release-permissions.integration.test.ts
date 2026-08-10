import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260810000300_cw004fd3b2b_governed_successor_release/migration.sql", import.meta.url)), "utf8");
const statements = sql.split(/;\s*(?:\r?\n|$)/u).map((value) => value.trim()).filter((value) => value.startsWith('INSERT INTO "permission"') || value.startsWith('INSERT INTO "role_permission"'));
const key = "commerce-execution-retry:release";

describe("CW-004F-D3B2B release permission snapshot", () => {
  let prisma: PrismaClient;
  const organizations: string[] = [];
  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });

  it("registers the dedicated Successor release permission", async () => {
    const permission = await prisma.permission.findUniqueOrThrow({ where: { key } });
    expect(permission.description?.length ?? 0).toBeGreaterThan(80);
  });

  it("snapshots only governance:manage and excludes adjacent Retry, Runtime and Dispatch grants", async () => {
    const organization = await prisma.organization.create({ data: { name: `CW-004F-D3B2B permissions ${randomUUID()}` } });
    organizations.push(organization.id);
    const role = (name: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${name}-${randomUUID()}`, name }, select: { id: true } });
    const [governor,view,record,review,consume,runtime,queue,manage] = await Promise.all([role("governor"),role("view"),role("record"),role("review"),role("consume"),role("runtime"),role("queue"),role("manage")]);
    await prisma.rolePermission.createMany({ data: [
      { organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" },
      { organizationId: organization.id, roleId: view.id, permissionKey: "commerce-execution-retry:view" },
      { organizationId: organization.id, roleId: record.id, permissionKey: "commerce-execution-retry:record" },
      { organizationId: organization.id, roleId: review.id, permissionKey: "commerce-execution-retry:review" },
      { organizationId: organization.id, roleId: consume.id, permissionKey: "commerce-execution-retry:consume" },
      { organizationId: organization.id, roleId: runtime.id, permissionKey: "commerce-execution-runtime:execute" },
      { organizationId: organization.id, roleId: queue.id, permissionKey: "commerce-dispatch:queue" },
      { organizationId: organization.id, roleId: manage.id, permissionKey: "commerce-dispatch:manage" }
    ] });
    expect(statements).toHaveLength(2);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: key } });
    expect(grants.map(({ roleId }) => roleId)).toEqual([governor.id]);
  });
});
