import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  canonicalJsonHash,
  createAttributeDefinition,
  createAttributeRequirement,
  createBrand,
  createFacility,
  createParty,
  createProductDesign,
  createProductDesignRevision,
  createProductFamily,
  createProductModel,
  createProductVariant,
  createSchemaPack,
  createSchemaPackVersion,
  createTradeItem,
  getParty,
  IdempotencyConflictError,
  listAttributeDefinitions,
  OptimisticConcurrencyError,
  PrismaClient,
  ProductCoreStateConflictError,
  releaseProductDesignRevision,
  releaseSchemaPackVersion,
  RLS_POLICY_ROLE,
  withTenantTransaction
} from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const ownerDatabaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerDatabaseUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerDatabaseUrl });
const organizations: string[] = [];
const protectedOrganizations = new Set<string>();
const globalAttributeIds: string[] = [];

interface Deferred {
  promise: Promise<void>;
  resolve: () => void;
}

function deferred(): Deferred {
  let resolve = (): void => undefined;
  const promise = new Promise<void>((resolvePromise) => {
    resolve = resolvePromise;
  });
  return { promise, resolve };
}

function prismaWithApplicationName(applicationName: string): PrismaClient {
  if (ownerDatabaseUrl === undefined) {
    throw new Error(
      "A database URL is required for deterministic concurrency tests."
    );
  }
  const url = new URL(ownerDatabaseUrl);
  url.searchParams.set("application_name", applicationName);
  return new PrismaClient({ datasourceUrl: url.toString() });
}

async function waitForBlockedApplication(
  applicationName: string
): Promise<void> {
  const deadline = Date.now() + 5_000;
  while (Date.now() < deadline) {
    const blocked = await prisma.$queryRaw<Array<{ blocked: boolean }>>`
      SELECT EXISTS (
        SELECT 1
        FROM pg_stat_activity
        WHERE application_name = ${applicationName}
          AND CARDINALITY(pg_blocking_pids(pid)) > 0
      ) AS "blocked"
    `;
    if (blocked[0]?.blocked === true) {
      return;
    }
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 20);
    });
  }
  throw new Error(
    `Database session ${applicationName} did not enter a lock wait.`
  );
}

function tenant(organizationId: string): TenantContext {
  return {
    organizationId,
    actorId: null,
    correlationId: randomUUID()
  };
}

async function createOrganization(label: string): Promise<string> {
  const id = randomUUID();
  await prisma.organization.create({
    data: { id, name: `CW-004B ${label} ${id}` }
  });
  organizations.push(id);
  return id;
}

async function cleanup(): Promise<void> {
  const removable = organizations.filter(
    (id) => !protectedOrganizations.has(id)
  );
  if (removable.length === 0) {
    return;
  }
  const organizationId = { in: removable };
  await prisma.externalIdentifier.deleteMany({ where: { organizationId } });
  await prisma.variantAxisValue.deleteMany({ where: { organizationId } });
  await prisma.tradeItem.deleteMany({ where: { organizationId } });
  await prisma.productVariant.deleteMany({ where: { organizationId } });
  await prisma.productModel.deleteMany({ where: { organizationId } });
  await prisma.productDesignRevision.deleteMany({
    where: { organizationId }
  });
  await prisma.productDesign.deleteMany({ where: { organizationId } });
  await prisma.productFamily.deleteMany({ where: { organizationId } });
  await prisma.brand.deleteMany({ where: { organizationId } });
  await prisma.facility.deleteMany({ where: { organizationId } });
  await prisma.party.deleteMany({ where: { organizationId } });
  await prisma.attributeRequirement.deleteMany({
    where: { organizationId }
  });
  await prisma.schemaPackVersion.deleteMany({ where: { organizationId } });
  await prisma.schemaPack.deleteMany({ where: { organizationId } });
  await prisma.attributeDefinition.deleteMany({
    where: { organizationId }
  });
  await prisma.outboxEvent.deleteMany({ where: { organizationId } });
  await prisma.entityRevision.deleteMany({ where: { organizationId } });
  await prisma.idempotencyRecord.deleteMany({ where: { organizationId } });
  await prisma.auditEvent.deleteMany({ where: { organizationId } });
  await prisma.organization.deleteMany({ where: { id: organizationId } });
}

beforeAll(async () => {
  await prisma.$connect();
});

afterAll(async () => {
  await cleanup();
  await prisma.attributeDefinition.deleteMany({
    where: { id: { in: globalAttributeIds } }
  });
  await prisma.$disconnect();
});

describe("CW-004B tenant identity constraints", () => {
  it("allows the same normalized code across tenants but not within one tenant", async () => {
    const [tenantA, tenantB] = await Promise.all([
      createOrganization("code tenant A"),
      createOrganization("code tenant B")
    ]);

    await expect(
      createParty(prisma, tenant(tenantA), randomUUID(), {
        code: "factory.owner",
        type: "LEGAL_ENTITY",
        name: "Synthetic owner A"
      })
    ).resolves.toMatchObject({
      data: { resourceType: "party", version: 1 }
    });
    await expect(
      createParty(prisma, tenant(tenantB), randomUUID(), {
        code: "FACTORY.OWNER",
        type: "LEGAL_ENTITY",
        name: "Synthetic owner B"
      })
    ).resolves.toMatchObject({
      data: { resourceType: "party", version: 1 }
    });
    await expect(
      createParty(prisma, tenant(tenantA), randomUUID(), {
        code: "FACTORY.OWNER",
        type: "LEGAL_ENTITY",
        name: "Duplicate synthetic owner"
      })
    ).rejects.toMatchObject({ code: "P2002" });
  });

  it("blocks cross-tenant reads, writes, and composite references", async () => {
    const [tenantA, tenantB] = await Promise.all([
      createOrganization("isolation tenant A"),
      createOrganization("isolation tenant B")
    ]);
    const partyB = await createParty(
      prisma,
      tenant(tenantB),
      randomUUID(),
      {
        code: "OWNER.B",
        type: "LEGAL_ENTITY",
        name: "Synthetic owner B"
      }
    );

    await expect(
      getParty(prisma, tenant(tenantA), partyB.data.id)
    ).rejects.toMatchObject({ name: "ProductCoreNotFoundError" });
    await expect(
      createFacility(prisma, tenant(tenantA), randomUUID(), {
        partyId: partyB.data.id,
        code: "FACILITY.A",
        type: "FACTORY",
        name: "Invalid cross-tenant facility"
      })
    ).rejects.toMatchObject({ code: "P2003" });

    await expect(
      withTenantTransaction(prisma, tenant(tenantA), (transaction) =>
        transaction.party.updateMany({
          where: { id: partyB.data.id },
          data: { name: "Forbidden update" }
        })
      )
    ).resolves.toMatchObject({ count: 0 });
  });
});

describe("CW-004B Product Core commands", () => {
  it("creates a tenant graph atomically, replays idempotently, and rejects duplicate signatures", async () => {
    const organizationId = await createOrganization("product graph");
    const context = tenant(organizationId);
    const party = await createParty(prisma, context, randomUUID(), {
      code: "OWNER",
      type: "LEGAL_ENTITY",
      name: "Synthetic owner"
    });
    const brand = await createBrand(prisma, context, randomUUID(), {
      ownerPartyId: party.data.id,
      code: "BRAND",
      name: "Synthetic brand"
    });
    const family = await createProductFamily(
      prisma,
      context,
      randomUUID(),
      { code: "FAMILY", name: "Synthetic family" }
    );
    const model = await createProductModel(
      prisma,
      context,
      randomUUID(),
      {
        familyId: family.data.id,
        brandId: brand.data.id,
        code: "MODEL",
        name: "Synthetic model"
      }
    );
    const attributeKey = `core.synthetic.axis_${randomUUID().replaceAll("-", "")}`;
    const attributeKeyIdempotency = randomUUID();
    const attributeInput = {
      key: attributeKey,
      name: "Synthetic axis",
      valueType: "TEXT" as const,
      jsonSchema: { type: "string" }
    };
    const attribute = await createAttributeDefinition(
      prisma,
      context,
      attributeKeyIdempotency,
      attributeInput
    );
    const replay = await createAttributeDefinition(
      prisma,
      context,
      attributeKeyIdempotency,
      attributeInput
    );
    expect(replay).toEqual(attribute);
    await expect(
      createAttributeDefinition(
        prisma,
        context,
        attributeKeyIdempotency,
        { ...attributeInput, name: "Different request" }
      )
    ).rejects.toBeInstanceOf(IdempotencyConflictError);

    const variantInput = {
      modelId: model.data.id,
      code: "MODEL.RED",
      name: "Synthetic red variant",
      axes: [
        {
          attributeDefinitionId: attribute.data.id,
          attributeScope: "TENANT" as const,
          value: "red"
        }
      ]
    };
    const variant = await createProductVariant(
      prisma,
      context,
      randomUUID(),
      variantInput
    );
    await expect(
      createProductVariant(prisma, context, randomUUID(), {
        ...variantInput,
        code: "MODEL.RED.DUPLICATE"
      })
    ).rejects.toMatchObject({ code: "P2002" });
    await expect(
      createTradeItem(prisma, context, randomUUID(), {
        variantId: variant.data.id,
        code: "TRADE.EACH",
        tradeLevel: "EACH"
      })
    ).resolves.toMatchObject({ data: { resourceType: "trade_item" } });

    const [audits, revisions, events] = await Promise.all([
      prisma.auditEvent.count({ where: { organizationId } }),
      prisma.entityRevision.count({ where: { organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId } })
    ]);
    expect(audits).toBe(revisions);
    expect(events).toBe(revisions);
    expect(events).toBeGreaterThanOrEqual(7);
  });

  it("rolls back domain, audit, revision, outbox, and idempotency on invalid references", async () => {
    const organizationId = await createOrganization("rollback");
    const context = tenant(organizationId);
    await expect(
      createFacility(prisma, context, randomUUID(), {
        partyId: randomUUID(),
        code: "INVALID.FACILITY",
        type: "FACTORY",
        name: "Invalid synthetic facility"
      })
    ).rejects.toMatchObject({ code: "P2003" });
    await expect(
      Promise.all([
        prisma.facility.count({ where: { organizationId } }),
        prisma.auditEvent.count({ where: { organizationId } }),
        prisma.entityRevision.count({ where: { organizationId } }),
        prisma.outboxEvent.count({ where: { organizationId } }),
        prisma.idempotencyRecord.count({ where: { organizationId } })
      ])
    ).resolves.toEqual([0, 0, 0, 0, 0]);
  });

  it("releases a design revision once, enforces optimistic concurrency, and protects history", async () => {
    const organizationId = await createOrganization("released revision");
    protectedOrganizations.add(organizationId);
    const context = tenant(organizationId);
    const family = await createProductFamily(
      prisma,
      context,
      randomUUID(),
      { code: "REV.FAMILY", name: "Revision family" }
    );
    const design = await createProductDesign(
      prisma,
      context,
      randomUUID(),
      { familyId: family.data.id, code: "REV.DESIGN" }
    );
    const revision = await createProductDesignRevision(
      prisma,
      context,
      randomUUID(),
      {
        designId: design.data.id,
        revisionNo: 1,
        content: { summary: "Synthetic revision" }
      }
    );
    await expect(
      releaseProductDesignRevision(
        prisma,
        context,
        randomUUID(),
        revision.data.id,
        1
      )
    ).resolves.toMatchObject({
      data: { status: "RELEASED", version: 2 }
    });
    await expect(
      releaseProductDesignRevision(
        prisma,
        context,
        randomUUID(),
        revision.data.id,
        1
      )
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    await expect(
      prisma.productDesignRevision.update({
        where: { id: revision.data.id },
        data: { contentHash: canonicalJsonHash({ changed: true }) }
      })
    ).rejects.toBeDefined();
    await expect(
      prisma.productDesignRevision.delete({
        where: { id: revision.data.id }
      })
    ).rejects.toBeDefined();
  });

  it("releases a Schema Pack Version atomically and protects the immutable history", async () => {
    const organizationId = await createOrganization(
      "released schema pack version"
    );
    protectedOrganizations.add(organizationId);
    const context = tenant(organizationId);
    const pack = await createSchemaPack(prisma, context, randomUUID(), {
      key: `core.synthetic.release_${randomUUID().replaceAll("-", "")}`,
      name: "Synthetic release pack"
    });
    const version = await createSchemaPackVersion(
      prisma,
      context,
      randomUUID(),
      {
        schemaPackId: pack.data.id,
        versionNo: 1,
        schemaDocument: { type: "object", additionalProperties: false }
      }
    );
    const definition = await createAttributeDefinition(
      prisma,
      context,
      randomUUID(),
      {
        key: `core.synthetic.release_requirement_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic release requirement attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    );
    const frozenRequirement = await createAttributeRequirement(
      prisma,
      context,
      randomUUID(),
      {
        schemaPackVersionId: version.data.id,
        attributeDefinitionId: definition.data.id,
        attributeScope: "TENANT",
        level: "REQUIRED",
        contextSignature: "frozen"
      }
    );
    const draftRequirement = await createAttributeRequirement(
      prisma,
      context,
      randomUUID(),
      {
        schemaPackVersionId: version.data.id,
        attributeDefinitionId: definition.data.id,
        attributeScope: "TENANT",
        level: "OPTIONAL",
        contextSignature: "draft-editable"
      }
    );
    await expect(
      prisma.attributeRequirement.update({
        where: { id: draftRequirement.data.id },
        data: { level: "RECOMMENDED" }
      })
    ).resolves.toMatchObject({ level: "RECOMMENDED" });
    await expect(
      prisma.attributeRequirement.delete({
        where: { id: draftRequirement.data.id }
      })
    ).resolves.toMatchObject({ id: draftRequirement.data.id });
    const releaseKey = randomUUID();
    const before = await Promise.all([
      prisma.auditEvent.count({ where: { organizationId } }),
      prisma.entityRevision.count({ where: { organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId } }),
      prisma.idempotencyRecord.count({ where: { organizationId } })
    ]);
    const released = await releaseSchemaPackVersion(
      prisma,
      context,
      releaseKey,
      version.data.id,
      1
    );
    expect(released).toMatchObject({
      data: { status: "RELEASED", version: 2 }
    });
    await expect(
      prisma.schemaPackVersion.findUniqueOrThrow({
        where: { id: version.data.id }
      })
    ).resolves.toMatchObject({ status: "RELEASED", rowVersion: 2 });
    const after = await Promise.all([
      prisma.auditEvent.count({ where: { organizationId } }),
      prisma.entityRevision.count({ where: { organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId } }),
      prisma.idempotencyRecord.count({ where: { organizationId } })
    ]);
    expect(after.map((count, index) => count - (before[index] ?? 0)))
      .toEqual([1, 1, 1, 1]);

    const failedCreateKey = randomUUID();
    const beforeFailedCreate = await Promise.all([
      prisma.attributeRequirement.count({ where: { organizationId } }),
      prisma.auditEvent.count({ where: { organizationId } }),
      prisma.entityRevision.count({ where: { organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId } }),
      prisma.idempotencyRecord.count({ where: { organizationId } })
    ]);
    await expect(
      createAttributeRequirement(
        prisma,
        context,
        failedCreateKey,
        {
          schemaPackVersionId: version.data.id,
          attributeDefinitionId: definition.data.id,
          attributeScope: "TENANT",
          level: "OPTIONAL",
          contextSignature: "forbidden-after-release"
        }
      )
    ).rejects.toBeInstanceOf(ProductCoreStateConflictError);
    const afterFailedCreate = await Promise.all([
      prisma.attributeRequirement.count({ where: { organizationId } }),
      prisma.auditEvent.count({ where: { organizationId } }),
      prisma.entityRevision.count({ where: { organizationId } }),
      prisma.outboxEvent.count({ where: { organizationId } }),
      prisma.idempotencyRecord.count({ where: { organizationId } })
    ]);
    expect(afterFailedCreate).toEqual(beforeFailedCreate);

    await expect(
      prisma.attributeRequirement.create({
        data: {
          scope: "TENANT",
          organizationId,
          schemaPackVersionId: version.data.id,
          attributeDefinitionId: definition.data.id,
          attributeScope: "TENANT",
          attributeOrganizationId: organizationId,
          level: "OPTIONAL",
          contextSignature: "owner-bypass-forbidden"
        }
      })
    ).rejects.toThrow(/CW004B_REQUIREMENT_VERSION_IMMUTABLE/u);
    await expect(
      prisma.attributeRequirement.update({
        where: { id: frozenRequirement.data.id },
        data: { level: "OPTIONAL" }
      })
    ).rejects.toThrow(/CW004B_REQUIREMENT_VERSION_IMMUTABLE/u);
    await expect(
      prisma.attributeRequirement.delete({
        where: { id: frozenRequirement.data.id }
      })
    ).rejects.toThrow(/CW004B_REQUIREMENT_VERSION_IMMUTABLE/u);
    await expect(
      prisma.attributeRequirement.findUniqueOrThrow({
        where: { id: frozenRequirement.data.id }
      })
    ).resolves.toMatchObject({
      level: "REQUIRED",
      contextSignature: "frozen"
    });

    const supersededVersion = await prisma.schemaPackVersion.create({
      data: {
        scope: "TENANT",
        organizationId,
        schemaPackId: pack.data.id,
        versionNo: 2,
        schemaDocument: { type: "object" },
        contentHash: canonicalJsonHash({ type: "object" })
      }
    });
    const supersededRequirement =
      await prisma.attributeRequirement.create({
        data: {
          scope: "TENANT",
          organizationId,
          schemaPackVersionId: supersededVersion.id,
          attributeDefinitionId: definition.data.id,
          attributeScope: "TENANT",
          attributeOrganizationId: organizationId,
          level: "REQUIRED",
          contextSignature: "superseded-frozen"
        }
      });
    await prisma.schemaPackVersion.update({
      where: { id: supersededVersion.id },
      data: { status: "SUPERSEDED", releasedAt: new Date() }
    });
    await expect(
      prisma.attributeRequirement.create({
        data: {
          scope: "TENANT",
          organizationId,
          schemaPackVersionId: supersededVersion.id,
          attributeDefinitionId: definition.data.id,
          attributeScope: "TENANT",
          attributeOrganizationId: organizationId,
          level: "OPTIONAL",
          contextSignature: "superseded-forbidden"
        }
      })
    ).rejects.toThrow(/CW004B_REQUIREMENT_VERSION_IMMUTABLE/u);
    await expect(
      prisma.attributeRequirement.update({
        where: { id: supersededRequirement.id },
        data: { level: "OPTIONAL" }
      })
    ).rejects.toThrow(/CW004B_REQUIREMENT_VERSION_IMMUTABLE/u);
    await expect(
      prisma.attributeRequirement.delete({
        where: { id: supersededRequirement.id }
      })
    ).rejects.toThrow(/CW004B_REQUIREMENT_VERSION_IMMUTABLE/u);

    await expect(
      releaseSchemaPackVersion(
        prisma,
        context,
        releaseKey,
        version.data.id,
        1
      )
    ).resolves.toEqual(released);
    await expect(
      releaseSchemaPackVersion(
        prisma,
        context,
        releaseKey,
        version.data.id,
        2
      )
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
    await expect(
      releaseSchemaPackVersion(
        prisma,
        context,
        randomUUID(),
        version.data.id,
        1
      )
    ).rejects.toBeInstanceOf(OptimisticConcurrencyError);
    await expect(
      prisma.schemaPackVersion.update({
        where: { id: version.data.id },
        data: { contentHash: canonicalJsonHash({ changed: true }) }
      })
    ).rejects.toBeDefined();
    await expect(
      prisma.schemaPackVersion.delete({ where: { id: version.data.id } })
    ).rejects.toBeDefined();
  });

  it(
    "rejects a Requirement write that waits behind an uncommitted release",
    async () => {
      const organizationId = await createOrganization(
        "release-first serialization"
      );
      protectedOrganizations.add(organizationId);
      const context = tenant(organizationId);
      const pack = await createSchemaPack(prisma, context, randomUUID(), {
        key: `core.synthetic.release_first_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic release-first pack"
      });
      const version = await createSchemaPackVersion(
        prisma,
        context,
        randomUUID(),
        {
          schemaPackId: pack.data.id,
          versionNo: 1,
          schemaDocument: { type: "object" }
        }
      );
      const definition = await createAttributeDefinition(
        prisma,
        context,
        randomUUID(),
        {
          key: `core.synthetic.release_first_requirement_${randomUUID().replaceAll("-", "")}`,
          name: "Synthetic release-first requirement",
          valueType: "TEXT",
          jsonSchema: { type: "string" }
        }
      );
      const publisherApplication = `cw004b_publish_first_${randomUUID()}`;
      const writerApplication = `cw004b_write_second_${randomUUID()}`;
      const publisher = prismaWithApplicationName(publisherApplication);
      const writer = prismaWithApplicationName(writerApplication);
      const releaseUpdated = deferred();
      const allowReleaseCommit = deferred();
      const failedKey = randomUUID();
      const beforeFailure = await Promise.all([
        prisma.attributeRequirement.count({ where: { organizationId } }),
        prisma.auditEvent.count({ where: { organizationId } }),
        prisma.entityRevision.count({ where: { organizationId } }),
        prisma.outboxEvent.count({ where: { organizationId } }),
        prisma.idempotencyRecord.count({ where: { organizationId } })
      ]);

      const releaseTransaction = publisher.$transaction(
        async (transaction) => {
          await transaction.schemaPackVersion.update({
            where: { id: version.data.id },
            data: {
              status: "RELEASED",
              releasedAt: new Date(),
              rowVersion: { increment: 1 }
            }
          });
          releaseUpdated.resolve();
          await allowReleaseCommit.promise;
        }
      );
      await releaseUpdated.promise;
      const requirementWrite = createAttributeRequirement(
        writer,
        context,
        failedKey,
        {
          schemaPackVersionId: version.data.id,
          attributeDefinitionId: definition.data.id,
          attributeScope: "TENANT",
          level: "REQUIRED",
          contextSignature: "must-not-cross-release"
        }
      );

      try {
        await waitForBlockedApplication(writerApplication);
        allowReleaseCommit.resolve();
        await releaseTransaction;
        await expect(requirementWrite).rejects.toThrow(
          /CW004B_REQUIREMENT_VERSION_IMMUTABLE/u
        );
        await expect(
          prisma.schemaPackVersion.findUniqueOrThrow({
            where: { id: version.data.id }
          })
        ).resolves.toMatchObject({ status: "RELEASED", rowVersion: 2 });
        const afterFailure = await Promise.all([
          prisma.attributeRequirement.count({ where: { organizationId } }),
          prisma.auditEvent.count({ where: { organizationId } }),
          prisma.entityRevision.count({ where: { organizationId } }),
          prisma.outboxEvent.count({ where: { organizationId } }),
          prisma.idempotencyRecord.count({ where: { organizationId } })
        ]);
        expect(afterFailure).toEqual(beforeFailure);
      } finally {
        allowReleaseCommit.resolve();
        await Promise.allSettled([releaseTransaction, requirementWrite]);
        await Promise.all([publisher.$disconnect(), writer.$disconnect()]);
      }
    },
    20_000
  );

  it(
    "waits to release while a Requirement write holds the parent share lock",
    async () => {
      const organizationId = await createOrganization(
        "requirement-first serialization"
      );
      protectedOrganizations.add(organizationId);
      const context = tenant(organizationId);
      const pack = await createSchemaPack(prisma, context, randomUUID(), {
        key: `core.synthetic.requirement_first_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic requirement-first pack"
      });
      const version = await createSchemaPackVersion(
        prisma,
        context,
        randomUUID(),
        {
          schemaPackId: pack.data.id,
          versionNo: 1,
          schemaDocument: { type: "object" }
        }
      );
      const definition = await createAttributeDefinition(
        prisma,
        context,
        randomUUID(),
        {
          key: `core.synthetic.requirement_first_attribute_${randomUUID().replaceAll("-", "")}`,
          name: "Synthetic requirement-first attribute",
          valueType: "TEXT",
          jsonSchema: { type: "string" }
        }
      );
      const writerApplication = `cw004b_write_first_${randomUUID()}`;
      const publisherApplication = `cw004b_publish_second_${randomUUID()}`;
      const writer = prismaWithApplicationName(writerApplication);
      const publisher = prismaWithApplicationName(publisherApplication);
      const requirementInserted = deferred();
      const allowRequirementCommit = deferred();
      const requirementId = randomUUID();

      const requirementTransaction = withTenantTransaction(
        writer,
        context,
        async (transaction) => {
          await transaction.attributeRequirement.create({
            data: {
              id: requirementId,
              scope: "TENANT",
              organizationId,
              schemaPackVersionId: version.data.id,
              attributeDefinitionId: definition.data.id,
              attributeScope: "TENANT",
              attributeOrganizationId: organizationId,
              level: "REQUIRED",
              contextSignature: "committed-before-release"
            }
          });
          requirementInserted.resolve();
          await allowRequirementCommit.promise;
        }
      );
      await requirementInserted.promise;
      const releaseResult = releaseSchemaPackVersion(
        publisher,
        context,
        randomUUID(),
        version.data.id,
        1
      );

      try {
        await waitForBlockedApplication(publisherApplication);
        allowRequirementCommit.resolve();
        await requirementTransaction;
        await expect(releaseResult).resolves.toMatchObject({
          data: { status: "RELEASED", version: 2 }
        });
        await expect(
          prisma.schemaPackVersion.findUniqueOrThrow({
            where: { id: version.data.id }
          })
        ).resolves.toMatchObject({ status: "RELEASED", rowVersion: 2 });
        await expect(
          prisma.attributeRequirement.findMany({
            where: { schemaPackVersionId: version.data.id },
            select: { id: true, contextSignature: true }
          })
        ).resolves.toEqual([
          {
            id: requirementId,
            contextSignature: "committed-before-release"
          }
        ]);
      } finally {
        allowRequirementCommit.resolve();
        await Promise.allSettled([
          requirementTransaction,
          releaseResult
        ]);
        await Promise.all([writer.$disconnect(), publisher.$disconnect()]);
      }
    },
    20_000
  );
});

describe("CW-004B GLOBAL and TENANT Schema Registry visibility", () => {
  it("reads GLOBAL plus active-tenant definitions and forbids tenant GLOBAL writes", async () => {
    const [tenantA, tenantB] = await Promise.all([
      createOrganization("schema tenant A"),
      createOrganization("schema tenant B")
    ]);
    const globalId = randomUUID();
    globalAttributeIds.push(globalId);
    await prisma.attributeDefinition.create({
      data: {
        id: globalId,
        scope: "GLOBAL",
        key: `core.synthetic.global_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic global attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    });
    const tenantDefinition = await createAttributeDefinition(
      prisma,
      tenant(tenantA),
      randomUUID(),
      {
        key: `core.synthetic.tenant_${randomUUID().replaceAll("-", "")}`,
        name: "Synthetic tenant attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    );
    await createAttributeDefinition(prisma, tenant(tenantB), randomUUID(), {
      key: `core.synthetic.other_${randomUUID().replaceAll("-", "")}`,
      name: "Other tenant attribute",
      valueType: "TEXT",
      jsonSchema: { type: "string" }
    });

    const visible = await listAttributeDefinitions(prisma, tenant(tenantA));
    const visibleJson = JSON.stringify(visible);
    expect(visibleJson).toContain(globalId);
    expect(visibleJson).toContain(tenantDefinition.data.id);
    expect(visibleJson).toContain('"scope":"GLOBAL"');

    await expect(
      withTenantTransaction(prisma, tenant(tenantA), (transaction) =>
        transaction.attributeDefinition.create({
          data: {
            scope: "GLOBAL",
            key: `core.synthetic.forbidden_${randomUUID().replaceAll("-", "")}`,
            name: "Forbidden global definition",
            valueType: "TEXT",
            jsonSchema: { type: "string" }
          }
        })
      )
    ).rejects.toBeDefined();

    const noContextGlobalCount = await prisma.$transaction(
      async (transaction) => {
        await transaction.$executeRawUnsafe(
          `SET LOCAL ROLE ${RLS_POLICY_ROLE}`
        );
        return transaction.attributeDefinition.count({
          where: { id: globalId }
        });
      }
    );
    expect(noContextGlobalCount).toBe(1);
  });
});
