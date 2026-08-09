import { randomUUID } from "node:crypto";

import {
  canonicalJsonHash,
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
const aiModelRegistryIds: string[] = [];
const globalSchemaIds: {
  attribute?: string;
  pack?: string;
  version?: string;
  requirement?: string;
} = {};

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
  const aiOrganizations = { in: organizationIds };
  await prisma.aIOutputCandidate.deleteMany({
    where: { organizationId: aiOrganizations }
  });
  await prisma.aIUsageRecord.deleteMany({
    where: { organizationId: aiOrganizations }
  });
  await prisma.aIRun.deleteMany({
    where: { organizationId: aiOrganizations }
  });
  await prisma.aIPromptVersion.deleteMany({
    where: { organizationId: aiOrganizations }
  });
  await prisma.aIContextSnapshot.deleteMany({
    where: { organizationId: aiOrganizations }
  });
  await prisma.aITaskDefinition.deleteMany({
    where: { organizationId: aiOrganizations }
  });
  await prisma.aIModelRegistry.deleteMany({
    where: { id: { in: aiModelRegistryIds } }
  });
  if (globalSchemaIds.requirement !== undefined) {
    await prisma.attributeRequirement.delete({
      where: { id: globalSchemaIds.requirement }
    });
  }
  if (globalSchemaIds.version !== undefined) {
    await prisma.schemaPackVersion.delete({
      where: { id: globalSchemaIds.version }
    });
  }
  if (globalSchemaIds.pack !== undefined) {
    await prisma.schemaPack.delete({ where: { id: globalSchemaIds.pack } });
  }
  if (globalSchemaIds.attribute !== undefined) {
    await prisma.attributeDefinition.delete({
      where: { id: globalSchemaIds.attribute }
    });
  }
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
      Array<{
        table: string;
        policy: string;
        command: string;
        roles: string[];
        using: string | null;
        check: string | null;
      }>
    >`
      SELECT
        tablename AS "table",
        policyname AS "policy",
        cmd AS "command",
        roles,
        qual AS "using",
        with_check AS "check"
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = ANY(${RLS_MANIFEST.map(({ table }) => table)})
    `;
    for (const manifest of RLS_MANIFEST) {
      if (manifest.visibility !== "TENANT_OR_GLOBAL") {
        const policy = policies.find(
          (candidate) =>
            candidate.table === manifest.table &&
            candidate.policy === manifest.policy
        );
        expect(policy?.command).toBe("ALL");
        if (
          manifest.table.startsWith("market_") ||
          manifest.table.startsWith("experiment_") ||
          manifest.table.startsWith("commerce_")
        ) {
          expect(policy?.roles).toContain(RLS_POLICY_ROLE);
        }
        expect(policy?.using).toContain("platform_current_tenant_id");
        expect(policy?.check).toContain("platform_current_tenant_id");
        continue;
      }

      const tablePolicies = policies.filter(
        ({ table }) => table === manifest.table
      );
      expect(
        tablePolicies.some(
          ({ command, roles }) =>
            command === "ALL" &&
            roles.includes(RLS_POLICY_ROLE)
        )
      ).toBe(false);
      const expectedPolicies = [
        { command: "select", policy: manifest.commandPolicies?.select },
        { command: "insert", policy: manifest.commandPolicies?.insert },
        { command: "update", policy: manifest.commandPolicies?.update },
        { command: "delete", policy: manifest.commandPolicies?.delete }
      ] as const;
      for (const { command, policy: expectedPolicy } of expectedPolicies) {
        const policy = tablePolicies.find(
          (candidate) => candidate.policy === expectedPolicy
        );
        expect(policy?.command).toBe(command.toUpperCase());
        expect(policy?.roles).toContain(RLS_POLICY_ROLE);
        if (command === "select") {
          expect(policy?.using).toContain("organization_id IS NULL");
          expect(policy?.using).toContain("platform_current_tenant_id");
          expect(policy?.check).toBeNull();
        } else {
          expect(`${policy?.using ?? ""} ${policy?.check ?? ""}`)
            .not.toContain("organization_id IS NULL");
          expect(`${policy?.using ?? ""} ${policy?.check ?? ""}`)
            .toContain("platform_current_tenant_id");
          if (command === "update") {
            expect(policy?.using).toContain("scope");
            expect(policy?.check).toContain("scope");
          }
        }
      }
    }
  });

  it("covers both CW-004F-A commercial tables with forced runtime-role policies", async () => {
    const commercialTables = ["commerce_catalog_item", "commerce_offer"];
    expect(
      RLS_MANIFEST.filter(({ table }) => commercialTables.includes(table)).map(
        ({ table, policy }) => ({ table, policy })
      )
    ).toEqual([
      {
        table: "commerce_catalog_item",
        policy: "tenant_isolation_commerce_catalog_item"
      },
      {
        table: "commerce_offer",
        policy: "tenant_isolation_commerce_offer"
      }
    ]);
    const rows = await prisma.$queryRaw<
      Array<{
        table: string;
        enabled: boolean;
        forced: boolean;
        command: string;
        roles: string[];
      }>
    >`
      SELECT
        c.relname AS "table",
        c.relrowsecurity AS "enabled",
        c.relforcerowsecurity AS "forced",
        p.cmd AS "command",
        p.roles AS "roles"
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      JOIN pg_policies AS p
        ON p.schemaname = n.nspname
       AND p.tablename = c.relname
      WHERE n.nspname = 'public'
        AND c.relname = ANY(${commercialTables})
      ORDER BY c.relname
    `;
    expect(rows).toEqual([
      {
        table: "commerce_catalog_item",
        enabled: true,
        forced: true,
        command: "ALL",
        roles: [RLS_POLICY_ROLE]
      },
      {
        table: "commerce_offer",
        enabled: true,
        forced: true,
        command: "ALL",
        roles: [RLS_POLICY_ROLE]
      }
    ]);
  });

  it("covers CW-004F-B pricing/capacity and CW-004F-C order tables with forced runtime-role policies", async () => {
    const tables = ["commerce_capacity_plan", "commerce_price_definition", "commerce_order", "commerce_order_line", "commerce_capacity_reservation"];
    expect(
      RLS_MANIFEST.filter(({ table }) => tables.includes(table)).map(
        ({ table, policy }) => ({ table, policy })
      )
    ).toEqual([
      {
        table: "commerce_price_definition",
        policy: "tenant_isolation_commerce_price_definition"
      },
      {
        table: "commerce_capacity_plan",
        policy: "tenant_isolation_commerce_capacity_plan"
      },
      {
        table: "commerce_order",
        policy: "tenant_isolation_commerce_order"
      },
      {
        table: "commerce_order_line",
        policy: "tenant_isolation_commerce_order_line"
      },
      {
        table: "commerce_capacity_reservation",
        policy: "tenant_isolation_commerce_capacity_reservation"
      }
    ]);
    const rows = await prisma.$queryRaw<
      Array<{ table: string; enabled: boolean; forced: boolean; command: string; roles: string[] }>
    >`
      SELECT c.relname AS "table", c.relrowsecurity AS "enabled",
        c.relforcerowsecurity AS "forced", p.cmd AS "command", p.roles AS "roles"
      FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace
      JOIN pg_policies p ON p.schemaname = n.nspname AND p.tablename = c.relname
      WHERE n.nspname = 'public' AND c.relname = ANY(${tables})
      ORDER BY c.relname
    `;
    expect(rows).toEqual([
      { table: "commerce_capacity_plan", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] },
      { table: "commerce_capacity_reservation", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] },
      { table: "commerce_order", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] },
      { table: "commerce_order_line", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] },
      { table: "commerce_price_definition", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] }
    ]);
  });

  it("covers CW-004F-D1 dispatch queue tables with forced runtime-role policies", async () => {
    const tables = ["commerce_adapter_dispatch", "commerce_adapter_dispatch_line", "commerce_execution_ticket"];
    expect(RLS_MANIFEST.filter(({ table }) => tables.includes(table)).map(({ table, policy }) => ({ table, policy }))).toEqual([
      { table: "commerce_adapter_dispatch", policy: "tenant_isolation_commerce_adapter_dispatch" },
      { table: "commerce_adapter_dispatch_line", policy: "tenant_isolation_commerce_adapter_dispatch_line" },
      { table: "commerce_execution_ticket", policy: "tenant_isolation_commerce_execution_ticket" }
    ]);
    const rows = await prisma.$queryRaw<Array<{ table: string; enabled: boolean; forced: boolean; command: string; roles: string[] }>>`
      SELECT c.relname AS "table", c.relrowsecurity AS "enabled", c.relforcerowsecurity AS "forced", p.cmd AS "command", p.roles AS "roles"
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_policies p ON p.schemaname=n.nspname AND p.tablename=c.relname
      WHERE n.nspname='public' AND c.relname=ANY(${tables}) ORDER BY c.relname
    `;
    expect(rows).toEqual([
      { table: "commerce_adapter_dispatch", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] },
      { table: "commerce_adapter_dispatch_line", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] },
      { table: "commerce_execution_ticket", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] }
    ]);
  });

  it("covers the CW-004F-D2A Execution Profile table with a forced runtime-role policy", async () => {
    expect(RLS_MANIFEST.filter(({ table }) => table === "commerce_execution_profile")).toEqual([
      { table: "commerce_execution_profile", tenantColumn: "organization_id", policy: "tenant_isolation_commerce_execution_profile" }
    ]);
    const rows = await prisma.$queryRaw<Array<{ table: string; enabled: boolean; forced: boolean; command: string; roles: string[] }>>`
      SELECT c.relname AS "table", c.relrowsecurity AS "enabled", c.relforcerowsecurity AS "forced", p.cmd AS "command", p.roles AS "roles"
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace JOIN pg_policies p ON p.schemaname=n.nspname AND p.tablename=c.relname
      WHERE n.nspname='public' AND c.relname='commerce_execution_profile'
    `;
    expect(rows).toEqual([
      { table: "commerce_execution_profile", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] }
    ]);
  });

  it("covers the CW-004F-D2B Execution Attempt table with a forced runtime-role policy", async () => {
    expect(RLS_MANIFEST.filter(({ table }) => table === "commerce_execution_attempt")).toEqual([
      { table: "commerce_execution_attempt", tenantColumn: "organization_id", policy: "tenant_isolation_commerce_execution_attempt" }
    ]);
    const rows = await prisma.$queryRaw<Array<{ table: string; enabled: boolean; forced: boolean; command: string; roles: string[] }>>`
      SELECT c.relname AS "table",c.relrowsecurity AS "enabled",c.relforcerowsecurity AS "forced",p.cmd AS "command",p.roles AS "roles"
      FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
      JOIN pg_policies p ON p.schemaname=n.nspname AND p.tablename=c.relname
      WHERE n.nspname='public' AND c.relname='commerce_execution_attempt'
    `;
    expect(rows).toEqual([{ table: "commerce_execution_attempt", enabled: true, forced: true, command: "ALL", roles: [RLS_POLICY_ROLE] }]);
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

describe("CW-004E-A AI Governance RLS coverage", () => {
  const aiTenantTables = [
    "ai_context_snapshot",
    "ai_output_candidate",
    "ai_prompt_version",
    "ai_run",
    "ai_task_definition",
    "ai_usage_record"
  ] as const;

  it("forces RLS and binds the application policy role on all six tables", async () => {
    const manifestTables = RLS_MANIFEST.filter(({ table }) =>
      table.startsWith("ai_")
    ).map(({ table }) => table);
    expect(manifestTables.sort()).toEqual([...aiTenantTables].sort());

    const states = await prisma.$queryRaw<
      Array<{ table: string; enabled: boolean; forced: boolean }>
    >`
      SELECT
        c.relname AS "table",
        c.relrowsecurity AS "enabled",
        c.relforcerowsecurity AS "forced"
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY(${aiTenantTables})
      ORDER BY c.relname
    `;
    expect(states).toHaveLength(aiTenantTables.length);
    expect(states.every(({ enabled, forced }) => enabled && forced)).toBe(
      true
    );

    const policies = await prisma.$queryRaw<
      Array<{
        table: string;
        command: string;
        roles: string[];
        using: string | null;
        check: string | null;
      }>
    >`
      SELECT
        tablename AS "table",
        cmd AS "command",
        roles,
        qual AS "using",
        with_check AS "check"
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = ANY(${aiTenantTables})
      ORDER BY tablename
    `;
    expect(policies).toHaveLength(aiTenantTables.length);
    for (const policy of policies) {
      expect(policy.command).toBe("ALL");
      expect(policy.roles).toContain(RLS_POLICY_ROLE);
      expect(policy.using).toContain("platform_current_tenant_id");
      expect(policy.check).toContain("platform_current_tenant_id");
    }
  });

  it("blocks cross-tenant reads, updates, and forged writes on every AI tenant table", async () => {
    const tenantA = await createOrganization("CW-004E-A tenant A");
    const tenantB = await createOrganization("CW-004E-A tenant B");
    const model = await prisma.aIModelRegistry.create({
      data: {
        providerKey: "synthetic",
        modelKey: `rls-${randomUUID()}`,
        modelVersion: "v1",
        displayName: "Synthetic RLS model",
        capabilities: ["DATABASE_TEST"]
      }
    });
    aiModelRegistryIds.push(model.id);
    const contextB = {
      organizationId: tenantB,
      actorId: null,
      correlationId: randomUUID()
    };
    const graph = await withTenantTransaction(
      prisma,
      contextB,
      async (transaction) => {
        const task = await transaction.aITaskDefinition.create({
          data: {
            organizationId: tenantB,
            key: `synthetic.rls_${randomUUID().replaceAll("-", "")}`,
            name: "Tenant B AI task",
            inputSchema: { type: "object" },
            outputSchema: { type: "object" },
            riskLevel: "LOW",
            allowedPurposes: ["DATABASE_TEST"]
          }
        });
        const prompt = await transaction.aIPromptVersion.create({
          data: {
            organizationId: tenantB,
            taskDefinitionId: task.id,
            version: 1,
            templateContent: "Synthetic tenant-isolation prompt.",
            templateHash: "e".repeat(64),
            variableSchema: { type: "object" }
          }
        });
        const context = await transaction.aIContextSnapshot.create({
          data: {
            organizationId: tenantB,
            sourceType: "SYNTHETIC",
            sourceId: randomUUID(),
            snapshotHash: "f".repeat(64)
          }
        });
        const run = await transaction.aIRun.create({
          data: {
            organizationId: tenantB,
            taskDefinitionId: task.id,
            promptVersionId: prompt.id,
            modelRegistryId: model.id,
            contextSnapshotId: context.id,
            correlationId: randomUUID()
          }
        });
        const candidate = await transaction.aIOutputCandidate.create({
          data: {
            organizationId: tenantB,
            runId: run.id,
            candidateType: "SYNTHETIC_RESULT",
            payload: { result: "tenant-b" },
            payloadHash: "1".repeat(64)
          }
        });
        const usage = await transaction.aIUsageRecord.create({
          data: {
            organizationId: tenantB,
            runId: run.id,
            executorType: "SYNTHETIC",
            inputUnits: 1,
            outputUnits: 1,
            latencyMs: 1,
            currency: "CNY"
          }
        });
        return { task, prompt, context, run, candidate, usage };
      }
    );
    const contextA = {
      organizationId: tenantA,
      actorId: null,
      correlationId: randomUUID()
    };

    await withTenantTransaction(prisma, contextA, async (transaction) => {
      await expect(
        Promise.all([
          transaction.aITaskDefinition.count({
            where: { id: graph.task.id }
          }),
          transaction.aIPromptVersion.count({
            where: { id: graph.prompt.id }
          }),
          transaction.aIContextSnapshot.count({
            where: { id: graph.context.id }
          }),
          transaction.aIRun.count({ where: { id: graph.run.id } }),
          transaction.aIOutputCandidate.count({
            where: { id: graph.candidate.id }
          }),
          transaction.aIUsageRecord.count({
            where: { id: graph.usage.id }
          })
        ])
      ).resolves.toEqual([0, 0, 0, 0, 0, 0]);

      const updates = await Promise.all([
        transaction.aITaskDefinition.updateMany({
          where: { id: graph.task.id },
          data: { name: "Forbidden" }
        }),
        transaction.aIPromptVersion.updateMany({
          where: { id: graph.prompt.id },
          data: { status: "APPROVED" }
        }),
        transaction.aIContextSnapshot.updateMany({
          where: { id: graph.context.id },
          data: { sourceType: "FORBIDDEN" }
        }),
        transaction.aIRun.updateMany({
          where: { id: graph.run.id },
          data: { failureCode: "FORBIDDEN" }
        }),
        transaction.aIOutputCandidate.updateMany({
          where: { id: graph.candidate.id },
          data: { candidateType: "FORBIDDEN" }
        }),
        transaction.aIUsageRecord.updateMany({
          where: { id: graph.usage.id },
          data: { latencyMs: 999 }
        })
      ]);
      expect(updates.map(({ count }) => count)).toEqual([0, 0, 0, 0, 0, 0]);

      await expect(
        transaction.aITaskDefinition.create({
          data: {
            organizationId: tenantB,
            key: `synthetic.forged_${randomUUID().replaceAll("-", "")}`,
            name: "Forbidden cross-tenant task",
            inputSchema: { type: "object" },
            outputSchema: { type: "object" },
            riskLevel: "LOW",
            allowedPurposes: ["DATABASE_TEST"]
          }
        })
      ).rejects.toBeDefined();
    });

    await expect(
      prisma.aITaskDefinition.findUniqueOrThrow({
        where: { id: graph.task.id }
      })
    ).resolves.toMatchObject({ name: "Tenant B AI task" });
    await expect(
      prisma.aIUsageRecord.findUniqueOrThrow({
        where: { id: graph.usage.id }
      })
    ).resolves.toMatchObject({ latencyMs: 1 });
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

describe("CW-004E-C Opportunity RLS manifest coverage", () => {
  const opportunityTables = [
    "opportunity_candidate",
    "opportunity_hypothesis",
    "opportunity_support_link",
    "opportunity_assessment"
  ] as const;

  it("forces RLS and binds omnicommerce_app on all four Opportunity tables", async () => {
    for (const table of opportunityTables) {
      expect(RLS_MANIFEST).toContainEqual({
        table,
        tenantColumn: "organization_id",
        policy: `tenant_isolation_${table}`
      });
    }
    const states = await prisma.$queryRaw<
      Array<{ table: string; enabled: boolean; forced: boolean }>
    >`
      SELECT
        c.relname AS "table",
        c.relrowsecurity AS "enabled",
        c.relforcerowsecurity AS "forced"
      FROM pg_class AS c
      JOIN pg_namespace AS n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public'
        AND c.relname = ANY(${[...opportunityTables]})
      ORDER BY c.relname
    `;
    expect(states).toHaveLength(4);
    expect(states.every(({ enabled, forced }) => enabled && forced)).toBe(true);
    const policies = await prisma.$queryRaw<
      Array<{
        table: string;
        command: string;
        roles: string[];
        using: string | null;
        check: string | null;
      }>
    >`
      SELECT
        tablename AS "table",
        cmd AS "command",
        roles,
        qual AS "using",
        with_check AS "check"
      FROM pg_policies
      WHERE schemaname = 'public'
        AND tablename = ANY(${[...opportunityTables]})
      ORDER BY tablename
    `;
    expect(policies).toHaveLength(4);
    for (const policy of policies) {
      expect(policy.command).toBe("ALL");
      expect(policy.roles).toContain(RLS_POLICY_ROLE);
      expect(policy.using).toContain("platform_current_tenant_id");
      expect(policy.check).toContain("platform_current_tenant_id");
    }
  });
});

describe("CW-004B GLOBAL Schema Registry write protection", () => {
  it("keeps all four GLOBAL tables read-only while TENANT rows remain manageable", async () => {
    const organizationId = await createOrganization(
      "CW-004B shared-schema tenant"
    );
    const suffix = randomUUID().replaceAll("-", "");
    const globalAttribute = await prisma.attributeDefinition.create({
      data: {
        scope: "GLOBAL",
        key: `core.synthetic.global_${suffix}`,
        name: "Global attribute original",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    });
    globalSchemaIds.attribute = globalAttribute.id;
    const globalPack = await prisma.schemaPack.create({
      data: {
        scope: "GLOBAL",
        key: `core.synthetic.pack_${suffix}`,
        name: "Global pack original"
      }
    });
    globalSchemaIds.pack = globalPack.id;
    const globalVersion = await prisma.schemaPackVersion.create({
      data: {
        scope: "GLOBAL",
        schemaPackId: globalPack.id,
        versionNo: 1,
        schemaDocument: { type: "object" },
        contentHash: canonicalJsonHash({ type: "object" })
      }
    });
    globalSchemaIds.version = globalVersion.id;
    const globalRequirement = await prisma.attributeRequirement.create({
      data: {
        scope: "GLOBAL",
        schemaPackVersionId: globalVersion.id,
        attributeDefinitionId: globalAttribute.id,
        attributeScope: "GLOBAL",
        level: "REQUIRED"
      }
    });
    globalSchemaIds.requirement = globalRequirement.id;
    const context = {
      organizationId,
      actorId: null,
      correlationId: randomUUID()
    };

    await withTenantTransaction(prisma, context, async (transaction) => {
      await expect(
        Promise.all([
          transaction.attributeDefinition.count({
            where: { id: globalAttribute.id }
          }),
          transaction.schemaPack.count({ where: { id: globalPack.id } }),
          transaction.schemaPackVersion.count({
            where: { id: globalVersion.id }
          }),
          transaction.attributeRequirement.count({
            where: { id: globalRequirement.id }
          })
        ])
      ).resolves.toEqual([1, 1, 1, 1]);

      await expect(
        transaction.attributeDefinition.updateMany({
          where: { id: globalAttribute.id },
          data: { name: "Forbidden global update" }
        })
      ).resolves.toMatchObject({ count: 0 });
      await expect(
        transaction.schemaPack.updateMany({
          where: { id: globalPack.id },
          data: {
            scope: "TENANT",
            organizationId,
            name: "Forbidden tenant hijack"
          }
        })
      ).resolves.toMatchObject({ count: 0 });
      await expect(
        transaction.schemaPackVersion.deleteMany({
          where: { id: globalVersion.id }
        })
      ).resolves.toMatchObject({ count: 0 });
      await expect(
        transaction.attributeRequirement.deleteMany({
          where: { id: globalRequirement.id }
        })
      ).resolves.toMatchObject({ count: 0 });

      const tenantAttribute = await transaction.attributeDefinition.create({
        data: {
          scope: "TENANT",
          organizationId,
          key: `core.synthetic.tenant_${suffix}`,
          name: "Tenant attribute",
          valueType: "TEXT",
          jsonSchema: { type: "string" }
        }
      });
      const tenantPack = await transaction.schemaPack.create({
        data: {
          scope: "TENANT",
          organizationId,
          key: `core.synthetic.tenant_pack_${suffix}`,
          name: "Tenant pack"
        }
      });
      const tenantVersion = await transaction.schemaPackVersion.create({
        data: {
          scope: "TENANT",
          organizationId,
          schemaPackId: tenantPack.id,
          versionNo: 1,
          schemaDocument: { type: "object" },
          contentHash: canonicalJsonHash({ type: "object" })
        }
      });
      const tenantRequirement =
        await transaction.attributeRequirement.create({
          data: {
            scope: "TENANT",
            organizationId,
            schemaPackVersionId: tenantVersion.id,
            attributeDefinitionId: tenantAttribute.id,
            attributeScope: "TENANT",
            attributeOrganizationId: organizationId,
            level: "REQUIRED"
          }
        });
      await expect(
        transaction.attributeDefinition.updateMany({
          where: { id: tenantAttribute.id },
          data: { name: "Tenant attribute updated" }
        })
      ).resolves.toMatchObject({ count: 1 });
      await transaction.attributeRequirement.delete({
        where: { id: tenantRequirement.id }
      });
      await transaction.schemaPackVersion.delete({
        where: { id: tenantVersion.id }
      });
      await transaction.schemaPack.delete({ where: { id: tenantPack.id } });
      await transaction.attributeDefinition.delete({
        where: { id: tenantAttribute.id }
      });
    });

    await expect(
      prisma.$transaction(async (transaction) => {
        await transaction.$executeRawUnsafe(
          `SET LOCAL ROLE ${RLS_POLICY_ROLE}`
        );
        await transaction.attributeDefinition.create({
          data: {
            scope: "TENANT",
            organizationId,
            key: `core.synthetic.no_context_${suffix}`,
            name: "Forbidden no-context row",
            valueType: "TEXT",
            jsonSchema: { type: "string" }
          }
        });
      })
    ).rejects.toBeDefined();

    await expect(
      Promise.all([
        prisma.attributeDefinition.findUniqueOrThrow({
          where: { id: globalAttribute.id }
        }),
        prisma.schemaPack.findUniqueOrThrow({
          where: { id: globalPack.id }
        }),
        prisma.schemaPackVersion.findUniqueOrThrow({
          where: { id: globalVersion.id }
        }),
        prisma.attributeRequirement.findUniqueOrThrow({
          where: { id: globalRequirement.id }
        })
      ])
    ).resolves.toMatchObject([
      { scope: "GLOBAL", organizationId: null, name: "Global attribute original" },
      { scope: "GLOBAL", organizationId: null, name: "Global pack original" },
      { scope: "GLOBAL", organizationId: null },
      { scope: "GLOBAL", organizationId: null }
    ]);
  });
});
