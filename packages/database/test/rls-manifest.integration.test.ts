import { randomUUID } from "node:crypto";

import {
  PrismaClient,
  RLS_MANIFEST,
  RLS_POLICY_ROLE,
  TENANT_GUC,
  withTenantTransaction
} from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerDatabaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerDatabaseUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerDatabaseUrl });
const organizationIds: string[] = [];
const permissionKeys: string[] = [];

async function createOrganization(name: string): Promise<string> {
  const id = randomUUID();
  await prisma.organization.create({ data: { id, name } });
  organizationIds.push(id);
  return id;
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await prisma.rolePermission.deleteMany({
    where: { organizationId: { in: organizationIds } }
  });
  await prisma.role.deleteMany({
    where: { organizationId: { in: organizationIds } }
  });
  await prisma.permission.deleteMany({
    where: { key: { in: permissionKeys } }
  });
  await prisma.organization.deleteMany({
    where: { id: { in: organizationIds } }
  });
  await prisma.$disconnect();
});

describe("CW-004A RLS manifest", () => {
  it("covers every tenant table with forced RLS and read/write policies", async () => {
    const runtimeRole =
      process.env.POSTGRES_APP_USER ?? "omnicommerce_runtime";
    const databaseTenantTables = await prisma.$queryRaw<Array<{ table: string }>>`
      SELECT DISTINCT c.table_name AS "table"
      FROM information_schema.columns AS c
      JOIN information_schema.tables AS t
        ON t.table_schema = c.table_schema
       AND t.table_name = c.table_name
      WHERE c.table_schema = 'public'
        AND t.table_type = 'BASE TABLE'
        AND (c.column_name = 'organization_id' OR c.table_name = 'organization')
      ORDER BY c.table_name
    `;
    expect(databaseTenantTables.map(({ table }) => table)).toEqual(
      [...RLS_MANIFEST].map(({ table }) => table).sort()
    );

    const states = await prisma.$queryRaw<
      Array<{
        table: string;
        enabled: boolean;
        forced: boolean;
        owner: string;
      }>
    >`
      SELECT
        c.relname AS "table",
        c.relrowsecurity AS "enabled",
        c.relforcerowsecurity AS "forced",
        pg_get_userbyid(c.relowner) AS "owner"
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY(${RLS_MANIFEST.map(({ table }) => table)})
      ORDER BY c.relname
    `;
    expect(states).toHaveLength(RLS_MANIFEST.length);
    expect(states.every(({ enabled, forced }) => enabled && forced)).toBe(true);
    expect(
      states.every(
        ({ owner }) =>
          owner !== RLS_POLICY_ROLE && owner !== runtimeRole
      )
    ).toBe(true);

    const policies = await prisma.$queryRaw<
      Array<{ table: string; policy: string; using: string; check: string }>
    >`
      SELECT
        tablename AS "table",
        policyname AS "policy",
        qual AS "using",
        with_check AS "check"
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = ANY(${RLS_MANIFEST.map(({ table }) => table)})
    `;
    for (const manifest of RLS_MANIFEST) {
      const policy = policies.find(
        (candidate) =>
          candidate.table === manifest.table &&
          candidate.policy === manifest.policy
      );
      expect(policy?.using).toContain("platform_current_tenant_id");
      expect(policy?.check).toContain("platform_current_tenant_id");
    }
  });

  it("uses a non-owner, non-superuser, non-BYPASSRLS policy role", async () => {
    const roles = await prisma.$queryRaw<
      Array<{
        role: string;
        superuser: boolean;
        bypassRls: boolean;
        canLogin: boolean;
      }>
    >`
      SELECT
        rolname AS "role",
        rolsuper AS "superuser",
        rolbypassrls AS "bypassRls",
        rolcanlogin AS "canLogin"
      FROM pg_roles
      WHERE rolname = ${RLS_POLICY_ROLE}
    `;
    expect(roles).toEqual([
      {
        role: RLS_POLICY_ROLE,
        superuser: false,
        bypassRls: false,
        canLogin: false
      }
    ]);

    const runtimeRole =
      process.env.POSTGRES_APP_USER ?? "omnicommerce_runtime";
    const runtimeRoles = await prisma.$queryRaw<
      Array<{
        role: string;
        superuser: boolean;
        bypassRls: boolean;
        canLogin: boolean;
        inheritsPolicyRole: boolean;
      }>
    >`
      SELECT
        runtime.rolname AS "role",
        runtime.rolsuper AS "superuser",
        runtime.rolbypassrls AS "bypassRls",
        runtime.rolcanlogin AS "canLogin",
        pg_has_role(runtime.oid, ${RLS_POLICY_ROLE}, 'MEMBER')
          AS "inheritsPolicyRole"
      FROM pg_roles AS runtime
      WHERE runtime.rolname = ${runtimeRole}
    `;
    expect(runtimeRoles).toEqual([
      {
        role: runtimeRole,
        superuser: false,
        bypassRls: false,
        canLogin: true,
        inheritsPolicyRole: true
      }
    ]);
  });
});

describe("CW-004A tenant isolation", () => {
  it("denies reads and writes without tenant context", async () => {
    const organizationId = await createOrganization(
      "CW-004A no-context tenant"
    );
    const visible = await prisma.$transaction(async (transaction) => {
      await transaction.$executeRawUnsafe(`SET LOCAL ROLE ${RLS_POLICY_ROLE}`);
      return transaction.organization.count({ where: { id: organizationId } });
    });
    expect(visible).toBe(0);

    await expect(
      prisma.$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(
          `SET LOCAL ROLE ${RLS_POLICY_ROLE}`
        );
        await transaction.organization.create({
          data: {
            id: randomUUID(),
            name: "CW-004A forbidden no-context tenant"
          }
        });
      })
    ).rejects.toBeDefined();
  });

  it("blocks cross-tenant read, update, delete, and composite references", async () => {
    const tenantA = await createOrganization("CW-004A tenant A");
    const tenantB = await createOrganization("CW-004A tenant B");
    const roleB = await prisma.role.create({
      data: {
        organizationId: tenantB,
        key: `role-${randomUUID()}`,
        name: "Synthetic tenant B role"
      }
    });
    const permissionKey = `fixture-${randomUUID()}:read`;
    permissionKeys.push(permissionKey);
    await prisma.permission.create({
      data: {
        key: permissionKey,
        description: "CW-004A synthetic permission"
      }
    });
    const contextA = {
      organizationId: tenantA,
      actorId: null,
      correlationId: randomUUID()
    };

    await withTenantTransaction(prisma, contextA, async (transaction) => {
      await expect(
        transaction.organization.findUnique({ where: { id: tenantB } })
      ).resolves.toBeNull();
      await expect(
        transaction.organization.updateMany({
          where: { id: tenantB },
          data: { name: "Forbidden update" }
        })
      ).resolves.toMatchObject({ count: 0 });
      await expect(
        transaction.organization.deleteMany({ where: { id: tenantB } })
      ).resolves.toMatchObject({ count: 0 });
      await expect(
        transaction.rolePermission.create({
          data: {
            organizationId: tenantA,
            roleId: roleB.id,
            permissionKey
          }
        })
      ).rejects.toBeDefined();
    });

    await expect(
      prisma.organization.findUniqueOrThrow({ where: { id: tenantB } })
    ).resolves.toMatchObject({ name: "CW-004A tenant B" });
  });

  it("does not leak SET LOCAL tenant context through pooled connections", async () => {
    const tenantA = await createOrganization("CW-004A pooled tenant A");
    await expect(
      withTenantTransaction(
        prisma,
        {
          organizationId: tenantA,
          actorId: null,
          correlationId: randomUUID()
        },
        (transaction) =>
          transaction.organization.count({ where: { id: tenantA } })
      )
    ).resolves.toBe(1);

    const currentSetting = await prisma.$queryRaw<
      Array<{ tenant: string | null }>
    >`
      SELECT NULLIF(current_setting(${TENANT_GUC}, true), '') AS tenant
    `;
    expect(currentSetting[0]?.tenant ?? null).toBeNull();

    const visibleWithoutContext = await prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRawUnsafe(
          `SET LOCAL ROLE ${RLS_POLICY_ROLE}`
        );
        return transaction.organization.count({ where: { id: tenantA } });
      }
    );
    expect(visibleWithoutContext).toBe(0);
  });
});
