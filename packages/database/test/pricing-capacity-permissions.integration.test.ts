import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const sql = readFileSync(
  fileURLToPath(
    new URL(
      "../../../prisma/migrations/20260803000200_cw004f_pricing_capacity_foundation/migration.sql",
      import.meta.url
    )
  ),
  "utf8"
);
const statements = sql
  .split(/;\s*(?:\r?\n|$)/u)
  .map((value) => value.trim())
  .filter(
    (value) =>
      value.startsWith('INSERT INTO "permission"') ||
      value.startsWith('INSERT INTO "role_permission"')
  );
const keys = [
  "commerce-price:view",
  "commerce-price:manage",
  "commerce-price:review",
  "commerce-capacity:view",
  "commerce-capacity:manage",
  "commerce-capacity:review"
];

describe("CW-004F-B pricing and capacity permission snapshot", () => {
  let prisma: PrismaClient;
  const organizations: string[] = [];

  beforeAll(() => {
    prisma =
      ownerUrl === undefined
        ? new PrismaClient()
        : new PrismaClient({ datasourceUrl: ownerUrl });
  });

  afterAll(async () => {
    await prisma.organization.deleteMany({ where: { id: { in: organizations } } });
    await prisma.$disconnect();
  });

  it("registers all six dedicated permissions", async () => {
    const found = await prisma.permission.findMany({ where: { key: { in: keys } } });
    expect(found).toHaveLength(6);
    expect(found.every(({ description }) => (description?.length ?? 0) > 20)).toBe(true);
  });

  it("applies a one-time Offer and governance snapshot only to matching roles", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004F-B permissions ${randomUUID()}` }
    });
    organizations.push(organization.id);
    const role = (key: string): Promise<{ id: string }> =>
      prisma.role.create({
        data: {
          organizationId: organization.id,
          key: `${key}-${randomUUID()}`,
          name: key
        },
        select: { id: true }
      });
    const [viewer, manager, reviewer, governor, control] = await Promise.all([
      role("viewer"),
      role("manager"),
      role("reviewer"),
      role("governor"),
      role("control")
    ]);
    await prisma.rolePermission.createMany({
      data: [
        {
          organizationId: organization.id,
          roleId: viewer.id,
          permissionKey: "commerce-offer:view"
        },
        {
          organizationId: organization.id,
          roleId: manager.id,
          permissionKey: "commerce-offer:manage"
        },
        {
          organizationId: organization.id,
          roleId: reviewer.id,
          permissionKey: "commerce-offer:review"
        },
        {
          organizationId: organization.id,
          roleId: governor.id,
          permissionKey: "governance:manage"
        }
      ]
    });

    expect(statements).toHaveLength(5);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    for (const statement of statements) await prisma.$executeRawUnsafe(statement);

    const grants = await prisma.rolePermission.findMany({
      where: { organizationId: organization.id, permissionKey: { in: keys } }
    });
    const roleKeys = (id: string): string[] =>
      grants
        .filter(({ roleId }) => roleId === id)
        .map(({ permissionKey }) => permissionKey)
        .sort();
    expect(roleKeys(viewer.id)).toEqual(["commerce-capacity:view", "commerce-price:view"]);
    expect(roleKeys(manager.id)).toEqual([
      "commerce-capacity:manage",
      "commerce-capacity:view",
      "commerce-price:manage",
      "commerce-price:view"
    ]);
    expect(roleKeys(reviewer.id)).toEqual([
      "commerce-capacity:review",
      "commerce-capacity:view",
      "commerce-price:review",
      "commerce-price:view"
    ]);
    expect(roleKeys(governor.id)).toEqual(keys.slice().sort());
    expect(roleKeys(control.id)).toEqual([]);
    const duplicates = await prisma.$queryRaw<Array<{ count: bigint }>>`
      SELECT COUNT(*) count
      FROM role_permission
      WHERE organization_id = ${organization.id}::uuid
        AND permission_key = ANY(${keys})
      GROUP BY role_id, permission_key
      HAVING COUNT(*) > 1
    `;
    expect(duplicates).toEqual([]);
  });
});
