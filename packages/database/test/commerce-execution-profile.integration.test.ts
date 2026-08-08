import { randomUUID } from "node:crypto";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import type { CommerceExecutionProfile } from "@prisma/client";
import {
  activateCommerceExecutionProfile,
  canonicalJsonHash,
  createCommerceExecutionProfile,
  disableCommerceExecutionProfile,
  getCommerceExecutionProfile,
  listCommerceExecutionProfiles,
  markCommerceExecutionProfileReady,
  PrismaClient,
  rejectCommerceExecutionProfile,
  submitCommerceExecutionProfile,
  updateCommerceExecutionProfile,
  withTenantTransaction
} from "@omnicommerce/database";
import type { CreateCommerceExecutionProfileInput } from "@omnicommerce/database";
import { createCommercialTestFixture, type CommercialTestFixture } from "@omnicommerce/database/commercial-test-support";
import { createTemporaryPostgresDatabase, type TemporaryPostgresDatabase } from "@omnicommerce/database/test-support";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
let database: TemporaryPostgresDatabase;
let prisma: PrismaClient;
let primary: CommercialTestFixture;
let secondary: CommercialTestFixture;

const profileInput = (owner: CommercialTestFixture, suffix = randomUUID().replaceAll("-", "")): CreateCommerceExecutionProfileInput => ({
  targetKey: `erp.${suffix}`,
  operationKey: "order.upsert",
  host: "api.partner.example",
  path: "/v1/orders",
  authMode: "BEARER_TOKEN" as const,
  credentialRef: `partner.${suffix}`,
  requestBuilderKey: "order.v1",
  responseParserKey: "order.v1",
  requestTimeoutMs: 10_000,
  maxRequestBytes: 262_144,
  maxResponseBytes: 1_048_576,
  ownerMemberId: owner.memberId
});

const kernel = (organizationId: string): Promise<number[]> => Promise.all([
  prisma.auditEvent.count({ where: { organizationId } }),
  prisma.entityRevision.count({ where: { organizationId } }),
  prisma.outboxEvent.count({ where: { organizationId } }),
  prisma.idempotencyRecord.count({ where: { organizationId } })
]);

function content(value: CommerceExecutionProfile): object {
  const iso = (date: Date | null): string | null => date?.toISOString() ?? null;
  return {
    targetKey: value.targetKey,
    operationKey: value.operationKey,
    host: value.host,
    port: value.port,
    path: value.path,
    authMode: value.authMode,
    credentialRef: value.credentialRef,
    requestBuilderKey: value.requestBuilderKey,
    responseParserKey: value.responseParserKey,
    requestTimeoutMs: value.requestTimeoutMs,
    maxRequestBytes: value.maxRequestBytes,
    maxResponseBytes: value.maxResponseBytes,
    ownerMemberId: value.ownerMemberId,
    status: value.status,
    reviewedByMemberId: value.reviewedByMemberId,
    reviewReason: value.reviewReason,
    activatedAt: iso(value.activatedAt),
    rejectedAt: iso(value.rejectedAt),
    disabledAt: iso(value.disabledAt),
    disableReason: value.disableReason
  };
}

async function createProfile(owner = primary): Promise<{ id: string; aggregateVersion: number }> {
  return createCommerceExecutionProfile(prisma, owner.context, randomUUID(), profileInput(owner));
}

async function pendingProfile(owner = primary): Promise<{ id: string; aggregateVersion: number }> {
  const created = await createProfile(owner);
  const ready = await markCommerceExecutionProfileReady(prisma, owner.context, randomUUID(), { id: created.id, expectedVersion: created.aggregateVersion });
  return submitCommerceExecutionProfile(prisma, owner.context, randomUUID(), { id: created.id, expectedVersion: ready.aggregateVersion });
}

async function activeProfile(owner = primary): Promise<{ id: string; aggregateVersion: number }> {
  const pending = await pendingProfile(owner);
  return activateCommerceExecutionProfile(prisma, owner.context, randomUUID(), { id: pending.id, expectedVersion: pending.aggregateVersion, reason: "Human approval for a governed execution profile definition only." });
}

function leafStrings(value: unknown): string[] {
  if (typeof value === "string") return [value];
  if (Array.isArray(value)) return value.flatMap(leafStrings);
  if (value !== null && typeof value === "object") return Object.values(value as Record<string, unknown>).flatMap(leafStrings);
  return [];
}

beforeAll(async () => {
  database = await createTemporaryPostgresDatabase({ prefix: "cw004fd2a", ...(ownerUrl === undefined ? {} : { baseUrl: ownerUrl }) });
  prisma = new PrismaClient({ datasourceUrl: database.databaseUrl });
  await prisma.$connect();
  const countryId = (await prisma.country.create({ data: { alpha2: "XE", alpha3: "XXE", numericCode: "988", name: "Synthetic Execution Profile Country" } })).id;
  primary = await createCommercialTestFixture(prisma, countryId, "cw004fd2a");
  secondary = await createCommercialTestFixture(prisma, countryId, "cw004fd2b");
}, 180_000);

afterAll(async () => {
  try { await prisma?.$disconnect(); } finally { await database?.drop(); }
}, 120_000);

describe("CW-004F-D2A Execution Profile foundation", () => {
  it("installs one D2A migration, three permissions and one FORCE-RLS table without an execution runtime", async () => {
    const migrations = await prisma.$queryRaw<Array<{ name: string }>>`SELECT migration_name name FROM _prisma_migrations WHERE finished_at IS NOT NULL ORDER BY migration_name`;
    expect(migrations).toHaveLength(34);
    expect(migrations.filter(({ name }) => name === "20260808000100_cw004fd2a_execution_profile_foundation")).toHaveLength(1);
    expect(await prisma.permission.count({ where: { key: { in: ["commerce-execution-config:view", "commerce-execution-config:manage", "commerce-execution-config:review"] } } })).toBe(3);
    const rls = await prisma.$queryRaw<Array<{ enabled: boolean; forced: boolean }>>`SELECT relrowsecurity enabled,relforcerowsecurity forced FROM pg_class WHERE relname='commerce_execution_profile'`;
    expect(rls).toEqual([{ enabled: true, forced: true }]);
    const schema = readFileSync(fileURLToPath(new URL("../../../prisma/schema.prisma", import.meta.url)), "utf8");
    for (const forbidden of ["model Credential", "model Secret", "model ExecutionAttempt", "model ExternalResponse", "model ExecutionWorker", "model RetryPolicy"]) expect(schema).not.toContain(forbidden);
  });

  it("creates, canonicalizes and replays one DRAFT with all five Kernel records", async () => {
    const suffix = randomUUID().replaceAll("-", "");
    const key = randomUUID();
    const before = await kernel(primary.organizationId);
    const input = { ...profileInput(primary, suffix), targetKey: ` ERP.${suffix.toUpperCase()} `, operationKey: " ORDER.Upsert ", host: " API.Partner.Example. ", credentialRef: ` PARTNER.${suffix.toUpperCase()} ` };
    const first = await createCommerceExecutionProfile(prisma, primary.context, key, input);
    const replay = await createCommerceExecutionProfile(prisma, primary.context, key, profileInput(primary, suffix));
    expect(replay).toEqual(first);
    const stored = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: first.id } });
    expect(stored).toMatchObject({ targetKey: `erp.${suffix}`, operationKey: "order.upsert", host: "api.partner.example", port: 443, credentialRef: `partner.${suffix}`, status: "DRAFT", rowVersion: 1 });
    expect(stored.contentHash).toBe(canonicalJsonHash(content(stored)));
    expect((await kernel(primary.organizationId)).map((value, index) => value - before[index]!)).toEqual([1, 1, 1, 1]);
  });

  it("rejects canonical and non-canonical IP literals while accepting numeric DNS labels without network access", async () => {
    const before = await kernel(primary.organizationId);
    for (const host of ["127.0.0.1", "127.1", "127.0.1", "2130706433", "0177.0.0.1", "0177.1", "0x7f000001", "0x7f.0.0.1", "0x7f.1", "::1", "[::1]", "2001:db8::1", "localhost", "api.localhost", "service.local", "service.lan", "service.home", "service.internal", "bad_host.example"]) {
      await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), host })).rejects.toThrow(/host/u);
    }
    expect(await kernel(primary.organizationId)).toEqual(before);
    for (const host of ["api.partner.example", "api1.partner.example", "123.api.example"]) {
      const created = await createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), host });
      await expect(prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: created.id } })).resolves.toMatchObject({ host });
    }
  });

  it("rejects unsafe paths, non-443 input, limit violations and secret-like request fields", async () => {
    for (const path of ["orders", "//orders", "/v1//orders", "/v1/../orders", "/v1/%2e%2e/orders", "/v1/%252e/orders", "/v1%2f..%2fadmin", "/v1%2F..%2Fadmin", "/v1%5c..%5cadmin", "/v1%5C..%5Cadmin", "/v1%252f..%252fadmin", "/v1%255c..%255cadmin", "/v1%25252f..%25252fadmin", "/v1/%0d%0aheader", "/v1/%250d%250aheader", "/v1/%00/orders", "/v1/%257f/orders", "/orders?q=1", "/orders#part", "/orders\\next"]) {
      await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), path })).rejects.toThrow(/path/u);
    }
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), port: 80 } as unknown as Parameters<typeof createCommerceExecutionProfile>[3])).rejects.toThrow(/Unexpected/u);
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), secret: "not-allowed" } as unknown as Parameters<typeof createCommerceExecutionProfile>[3])).rejects.toThrow(/Unexpected/u);
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), requestTimeoutMs: 999 })).rejects.toThrow(/requestTimeoutMs/u);
    const portConstraint = await prisma.$queryRaw<Array<{ definition: string }>>`SELECT pg_get_constraintdef(oid) definition FROM pg_constraint WHERE conname='commerce_execution_profile_port_check'`;
    expect(portConstraint[0]?.definition.replaceAll(" ", "")).toContain("port=443");
  });

  it("enforces NONE and BEARER_TOKEN credential-reference combinations", async () => {
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), authMode: "NONE", credentialRef: "partner.secret" })).rejects.toThrow(/credentialRef/u);
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), authMode: "BEARER_TOKEN", credentialRef: null })).rejects.toThrow(/credentialRef/u);
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), credentialRef: "aaa.bbb.ccc" })).rejects.toThrow(/opaque alias/u);
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), authMode: "NONE", credentialRef: null })).resolves.toMatchObject({ status: "DRAFT" });
  });

  it("updates only a DRAFT, replays the canonical patch and freezes configuration at READY", async () => {
    const created = await createProfile();
    const key = randomUUID();
    const first = await updateCommerceExecutionProfile(prisma, primary.context, key, { id: created.id, expectedVersion: 1, path: " /v2/orders ", requestTimeoutMs: 12_000 });
    const replay = await updateCommerceExecutionProfile(prisma, primary.context, key, { id: created.id, expectedVersion: 1, path: "/v2/orders", requestTimeoutMs: 12_000 });
    expect(replay).toEqual(first);
    const ready = await markCommerceExecutionProfileReady(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: first.aggregateVersion });
    await expect(updateCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: ready.aggregateVersion, path: "/v3/orders" })).rejects.toMatchObject({ code: "COMMERCE_EXECUTION_PROFILE_NOT_DRAFT" });
  });

  it("runs READY, SUBMIT and ACTIVATE without calling fetch", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockRejectedValue(new Error("network must not be called"));
    try {
      const pending = await pendingProfile();
      const active = await activateCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: pending.id, expectedVersion: pending.aggregateVersion, reason: "Human approval of configuration metadata only." });
      expect(active).toMatchObject({ status: "ACTIVE", aggregateVersion: 4 });
      expect(fetchSpy).not.toHaveBeenCalled();
      expect(await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: active.id } })).toMatchObject({ status: "ACTIVE", reviewReason: "Human approval of configuration metadata only." });
    } finally { fetchSpy.mockRestore(); }
  });

  it("supports REJECTED replacement while preserving terminal history", async () => {
    const pending = await pendingProfile();
    const original = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: pending.id } });
    await rejectCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: pending.id, expectedVersion: pending.aggregateVersion, reason: "Reject this configuration definition." });
    const replacement = await createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), targetKey: original.targetKey, operationKey: original.operationKey });
    expect(replacement.id).not.toBe(pending.id);
    expect(await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "REJECTED" });
  });

  it("supports DISABLED replacement while preserving the original ACTIVE review history", async () => {
    const active = await activeProfile();
    const original = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: active.id } });
    await disableCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: active.id, expectedVersion: active.aggregateVersion, reason: "Disable this configuration alias before rotation." });
    const replacement = await createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), targetKey: original.targetKey, operationKey: original.operationKey });
    expect(replacement.id).not.toBe(active.id);
    expect(await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: active.id } })).toMatchObject({ status: "DISABLED", reviewReason: "Human approval for a governed execution profile definition only.", disableReason: "Disable this configuration alias before rotation." });
  });

  it("blocks duplicate open target and operation keys", async () => {
    const first = await createProfile();
    const stored = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: first.id } });
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), targetKey: stored.targetKey, operationKey: stored.operationKey })).rejects.toMatchObject({ code: "COMMERCE_EXECUTION_PROFILE_CONFLICT" });
  });

  it("rejects direct initial-state, hash, missing-revision and delete bypasses", async () => {
    const created = await createProfile();
    const stored = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: created.id } });
    await expect(withTenantTransaction(prisma, primary.context, (tx) => tx.commerceExecutionProfile.create({ data: { ...stored, id: randomUUID(), status: "READY" } }))).rejects.toThrow(/CW004FD2A_PROFILE_INITIAL_STATE_INVALID/u);
    await expect(withTenantTransaction(prisma, primary.context, (tx) => tx.commerceExecutionProfile.update({ where: { id: stored.id }, data: { rowVersion: { increment: 1 }, contentHash: "0".repeat(64) } }))).rejects.toThrow(/CW004FD2A_PROFILE_HASH_INVALID/u);
    const revised = { ...stored, path: "/v2/direct", rowVersion: stored.rowVersion + 1 };
    await expect(withTenantTransaction(prisma, primary.context, (tx) => tx.commerceExecutionProfile.update({ where: { id: stored.id }, data: { path: revised.path, rowVersion: { increment: 1 }, contentHash: canonicalJsonHash(content(revised)) } }))).rejects.toThrow(/CW004FD2A_PROFILE_REVISION_INVALID/u);
    await expect(withTenantTransaction(prisma, primary.context, (tx) => tx.commerceExecutionProfile.delete({ where: { id: stored.id } }))).rejects.toThrow(/CW004FD2A_PROFILE_DELETE_FORBIDDEN/u);
  });

  it("rejects encoded separators and controls at the database CHECK with exact hashes and revisions", async () => {
    const created = await createProfile();
    const stored = await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: created.id } });
    const before = await kernel(primary.organizationId);
    for (const unsafePath of ["/v1%2f..%2fadmin", "/v1%252f..%252fadmin", "/v1%5c..%5cadmin", "/v1%250d%250aheader"]) {
      const forged = { ...stored, path: unsafePath, rowVersion: stored.rowVersion + 1 };
      const contentHash = canonicalJsonHash(content(forged));
      const payloadHash = canonicalJsonHash({ id: forged.id, aggregateVersion: forged.rowVersion, contentHash, ...content(forged) });
      await expect(withTenantTransaction(prisma, primary.context, async (tx) => {
        await tx.entityRevision.create({ data: { organizationId: primary.organizationId, entityType: "COMMERCE_EXECUTION_PROFILE", entityId: forged.id, entityVersion: forged.rowVersion, payloadHash, changeSummary: { operation: "FORGED_UNSAFE_PATH" }, actorId: primary.context.actorId, correlationId: primary.context.correlationId } });
        await tx.$executeRaw`UPDATE commerce_execution_profile SET path=${unsafePath}, row_version=${forged.rowVersion}, content_hash=${contentHash}, updated_at=NOW() WHERE organization_id=${primary.organizationId}::uuid AND id=${forged.id}::uuid`;
      })).rejects.toThrow(/commerce_execution_profile_path_check/u);
    }
    expect(await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: stored.id } })).toMatchObject({ path: stored.path, rowVersion: stored.rowVersion, contentHash: stored.contentHash });
    expect(await kernel(primary.organizationId)).toEqual(before);
  });

  it("rejects direct numeric IPv4-form inserts at the database CHECK with exact hashes and revisions", async () => {
    const before = await kernel(primary.organizationId);
    for (const unsafeHost of ["127.1", "2130706433"]) {
      const createdAt = new Date();
      const draft: CommerceExecutionProfile = { id: randomUUID(), organizationId: primary.organizationId, targetKey: `erp.direct.${randomUUID().replaceAll("-", "")}`, operationKey: "order.upsert", host: unsafeHost, port: 443, path: "/v1/orders", authMode: "BEARER_TOKEN", credentialRef: `partner.${randomUUID().replaceAll("-", "")}`, requestBuilderKey: "order.v1", responseParserKey: "order.v1", requestTimeoutMs: 10_000, maxRequestBytes: 262_144, maxResponseBytes: 1_048_576, status: "DRAFT", rowVersion: 1, contentHash: "", ownerMemberId: primary.memberId, reviewedByMemberId: null, reviewReason: null, activatedAt: null, rejectedAt: null, disabledAt: null, disableReason: null, createdAt, updatedAt: createdAt };
      draft.contentHash = canonicalJsonHash(content(draft));
      const payloadHash = canonicalJsonHash({ id: draft.id, aggregateVersion: draft.rowVersion, contentHash: draft.contentHash, ...content(draft) });
      await expect(withTenantTransaction(prisma, primary.context, async (tx) => {
        await tx.entityRevision.create({ data: { organizationId: primary.organizationId, entityType: "COMMERCE_EXECUTION_PROFILE", entityId: draft.id, entityVersion: draft.rowVersion, payloadHash, changeSummary: { operation: "FORGED_NUMERIC_IPV4_HOST" }, actorId: primary.context.actorId, correlationId: primary.context.correlationId } });
        await tx.commerceExecutionProfile.create({ data: draft });
      })).rejects.toThrow(/commerce_execution_profile_host_check/u);
      expect(await prisma.commerceExecutionProfile.findUnique({ where: { id: draft.id } })).toBeNull();
    }
    expect(await kernel(primary.organizationId)).toEqual(before);
  });

  it("serializes concurrent READY commands with exactly one winner", async () => {
    const created = await createProfile();
    const before = await kernel(primary.organizationId);
    const outcomes = await Promise.allSettled([
      markCommerceExecutionProfileReady(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: 1 }),
      markCommerceExecutionProfileReady(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: 1 })
    ]);
    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect((await kernel(primary.organizationId))[3]! - before[3]!).toBe(1);
  });

  it("serializes concurrent ACTIVATE commands with exactly one winner", async () => {
    const pending = await pendingProfile();
    const outcomes = await Promise.allSettled([
      activateCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: pending.id, expectedVersion: pending.aggregateVersion, reason: "First human activation decision." }),
      activateCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: pending.id, expectedVersion: pending.aggregateVersion, reason: "Second human activation decision." })
    ]);
    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: pending.id } })).toMatchObject({ status: "ACTIVE", rowVersion: 4 });
  });

  it("serializes concurrent DISABLE commands with exactly one winner", async () => {
    const active = await activeProfile();
    const outcomes = await Promise.allSettled([
      disableCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: active.id, expectedVersion: active.aggregateVersion, reason: "First human disable decision." }),
      disableCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: active.id, expectedVersion: active.aggregateVersion, reason: "Second human disable decision." })
    ]);
    expect(outcomes.filter(({ status }) => status === "fulfilled")).toHaveLength(1);
    expect(await prisma.commerceExecutionProfile.findUniqueOrThrow({ where: { id: active.id } })).toMatchObject({ status: "DISABLED", rowVersion: 5 });
  });

  it("uses exact Outbox payload keys and excludes credentials, endpoints and reasons from Kernel summaries", async () => {
    const suffix = randomUUID().replaceAll("-", "");
    const credentialRef = `sensitive.${suffix}`;
    const created = await createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary, suffix), credentialRef });
    const updated = await updateCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: 1, path: "/v2/sensitive" });
    const ready = await markCommerceExecutionProfileReady(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: updated.aggregateVersion });
    const pending = await submitCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: ready.aggregateVersion });
    await rejectCommerceExecutionProfile(prisma, primary.context, randomUUID(), { id: created.id, expectedVersion: pending.aggregateVersion, reason: "Sensitive human rejection explanation." });
    const events = await prisma.outboxEvent.findMany({ where: { organizationId: primary.organizationId, aggregateId: created.id }, orderBy: { occurredAt: "asc" } });
    const expectedKeys = ["aggregateVersion", "authMode", "contentHash", "id", "operationKey", "status", "targetKey"];
    expect(events.map(({ eventType }) => eventType)).toEqual(["commerce.execution.profile.created.v1", "commerce.execution.profile.updated.v1", "commerce.execution.profile.status.changed.v1", "commerce.execution.profile.status.changed.v1", "commerce.execution.profile.status.changed.v1"]);
    for (const event of events) expect(Object.keys(event.payload as Record<string, unknown>).sort()).toEqual(expectedKeys);
    const audits = await prisma.auditEvent.findMany({ where: { organizationId: primary.organizationId, resourceId: created.id }, select: { summary: true } });
    const revisions = await prisma.entityRevision.findMany({ where: { organizationId: primary.organizationId, entityType: "COMMERCE_EXECUTION_PROFILE", entityId: created.id }, select: { changeSummary: true } });
    const values = leafStrings([...events.map(({ payload }) => payload), ...audits.map(({ summary }) => summary), ...revisions.map(({ changeSummary }) => changeSummary)]);
    for (const secret of [credentialRef, "api.partner.example", "/v2/sensitive", "Sensitive human rejection explanation."]) expect(values).not.toContain(secret);
  });

  it("enforces cross-tenant RLS, hides foreign profiles and rejects cross-tenant owners", async () => {
    const foreign = await createProfile(secondary);
    expect(await withTenantTransaction(prisma, primary.context, (tx) => tx.commerceExecutionProfile.findUnique({ where: { id: foreign.id } }))).toBeNull();
    await expect(getCommerceExecutionProfile(prisma, primary.context, foreign.id)).rejects.toMatchObject({ name: "ExecutionProfileNotFoundError" });
    expect((await listCommerceExecutionProfiles(prisma, primary.context)).items.some(({ id }) => id === foreign.id)).toBe(false);
    await expect(createCommerceExecutionProfile(prisma, primary.context, randomUUID(), { ...profileInput(primary), ownerMemberId: secondary.memberId })).rejects.toThrow(/ACTIVE owner/u);
  });
});
