import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { PrismaClient } from "../src/index.js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const sql = readFileSync(fileURLToPath(new URL("../../../prisma/migrations/20260803000300_cw004f_order_commitment_foundation/migration.sql", import.meta.url)), "utf8");
const statements = sql.split(/;\s*(?:\r?\n|$)/u).map((value) => value.trim()).filter((value) => value.startsWith('INSERT INTO "permission"') || value.startsWith('INSERT INTO "role_permission"'));
const keys = ["commerce-order:view", "commerce-order:manage", "commerce-order:review", "commerce-capacity-reservation:view"];

describe("CW-004F-C Order permission snapshot", () => {
  let prisma: PrismaClient;
  const organizations: string[] = [];
  beforeAll(() => { prisma = ownerUrl === undefined ? new PrismaClient() : new PrismaClient({ datasourceUrl: ownerUrl }); });
  afterAll(async () => { await prisma.organization.deleteMany({ where: { id: { in: organizations } } }); await prisma.$disconnect(); });

  it("registers four dedicated permissions with locked descriptions", async () => {
    const rows = await prisma.permission.findMany({ where: { key: { in: keys } }, orderBy: { key: "asc" } });
    expect(rows).toHaveLength(4);
    expect(rows.every(({ description }) => (description?.length ?? 0) > 20)).toBe(true);
  });

  it("takes an idempotent one-time snapshot only from complete predecessor grants", async () => {
    const organization = await prisma.organization.create({ data: { name: `CW-004F-C permissions ${randomUUID()}` } }); organizations.push(organization.id);
    const role = (key: string): Promise<{ id: string }> => prisma.role.create({ data: { organizationId: organization.id, key: `${key}-${randomUUID()}`, name: key }, select: { id: true } });
    const [offerViewer, completeViewer, partialManager, completeManager, completeReviewer, governor, control] = await Promise.all([role("offer-viewer"), role("complete-viewer"), role("partial-manager"), role("complete-manager"), role("complete-reviewer"), role("governor"), role("control")]);
    await prisma.rolePermission.createMany({ data: [
      { organizationId: organization.id, roleId: offerViewer.id, permissionKey: "commerce-offer:view" },
      { organizationId: organization.id, roleId: completeViewer.id, permissionKey: "commerce-price:view" }, { organizationId: organization.id, roleId: completeViewer.id, permissionKey: "commerce-capacity:view" },
      { organizationId: organization.id, roleId: partialManager.id, permissionKey: "commerce-price:manage" },
      { organizationId: organization.id, roleId: completeManager.id, permissionKey: "commerce-price:manage" }, { organizationId: organization.id, roleId: completeManager.id, permissionKey: "commerce-capacity:manage" },
      { organizationId: organization.id, roleId: completeReviewer.id, permissionKey: "commerce-price:review" }, { organizationId: organization.id, roleId: completeReviewer.id, permissionKey: "commerce-capacity:review" },
      { organizationId: organization.id, roleId: governor.id, permissionKey: "governance:manage" }
    ] });
    expect(statements).toHaveLength(6); for (const statement of statements) await prisma.$executeRawUnsafe(statement); for (const statement of statements) await prisma.$executeRawUnsafe(statement);
    const grants = await prisma.rolePermission.findMany({ where: { organizationId: organization.id, permissionKey: { in: keys } } });
    const forRole = (id: string): string[] => grants.filter(({ roleId }) => roleId === id).map(({ permissionKey }) => permissionKey).sort();
    expect(forRole(offerViewer.id)).toEqual(["commerce-order:view"]);
    expect(forRole(completeViewer.id)).toEqual(["commerce-order:view"]);
    expect(forRole(partialManager.id)).toEqual([]);
    expect(forRole(completeManager.id)).toEqual(["commerce-order:manage", "commerce-order:view"]);
    expect(forRole(completeReviewer.id)).toEqual(["commerce-order:review", "commerce-order:view"]);
    expect(forRole(governor.id)).toEqual(keys.slice().sort());
    expect(forRole(control.id)).toEqual([]);
  });
});
