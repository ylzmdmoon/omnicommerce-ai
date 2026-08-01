import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  BackgroundJobLeaseError,
  canonicalJsonHash,
  claimBackgroundJobs,
  claimOutboxEvents,
  completeBackgroundJob,
  consumeInboxMessage,
  dispatchOutboxBatch,
  enqueueBackgroundJob,
  executeIdempotentKernelCommand,
  failBackgroundJob,
  IdempotencyConflictError,
  InboxPayloadConflictError,
  heartbeatBackgroundJob,
  loadClaimedBackgroundJob,
  Prisma,
  PrismaClient,
  startBackgroundJob,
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

function tenant(organizationId: string): TenantContext {
  return {
    organizationId,
    actorId: null,
    correlationId: randomUUID()
  };
}

async function createOrganization(): Promise<string> {
  const id = randomUUID();
  await prisma.organization.create({
    data: { id, name: `CW-004A synthetic tenant ${id}` }
  });
  organizations.push(id);
  return id;
}

async function cleanup(): Promise<void> {
  if (organizations.length === 0) {
    return;
  }
  const organizationId = { in: organizations };
  await prisma.jobAttempt.deleteMany({ where: { organizationId } });
  await prisma.backgroundJob.deleteMany({ where: { organizationId } });
  await prisma.inboxMessage.deleteMany({ where: { organizationId } });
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
  await prisma.$disconnect();
});

describe("CW-004A transactional kernel", () => {
  it("commits domain state, audit, revision, outbox, and idempotency together", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const aggregateId = organizationId;
    let executions = 0;
    const command = {
      tenant: context,
      scope: "organization.rename",
      idempotencyKey: randomUUID(),
      request: { name: "Renamed synthetic tenant" },
      responseStatus: 200,
      audit: {
        action: "organization.renamed",
        resourceType: "organization",
        resourceId: aggregateId
      },
      revision: {
        entityType: "organization",
        entityId: aggregateId,
        entityVersion: 2,
        payloadHash: canonicalJsonHash({ name: "Renamed synthetic tenant" })
      },
      event: {
        source: "/omnicommerce/platform",
        type: "com.omnicommerce.organization.renamed.v1",
        subject: `organization/${aggregateId}`,
        aggregateType: "organization",
        aggregateId,
        aggregateVersion: 2,
        classification: "INTERNAL",
        payload: { organizationId: aggregateId, changed: ["name"] }
      },
      execute: async (
        transaction: Prisma.TransactionClient
      ): Promise<{ organizationId: string; version: number }> => {
        executions += 1;
        await transaction.organization.update({
          where: { id: aggregateId },
          data: {
            name: "Renamed synthetic tenant",
            rowVersion: { increment: 1 }
          }
        });
        return { organizationId: aggregateId, version: 2 };
      }
    };

    const [first, replay] = await Promise.all([
      executeIdempotentKernelCommand(prisma, command),
      executeIdempotentKernelCommand(prisma, command)
    ]);

    expect(first).toEqual({ organizationId: aggregateId, version: 2 });
    expect(replay).toEqual(first);
    expect(executions).toBe(1);
    await expect(
      prisma.organization.findUniqueOrThrow({ where: { id: aggregateId } })
    ).resolves.toMatchObject({
      name: "Renamed synthetic tenant",
      rowVersion: 2
    });
    await expect(
      Promise.all([
        prisma.auditEvent.count({ where: { organizationId } }),
        prisma.entityRevision.count({ where: { organizationId } }),
        prisma.outboxEvent.count({ where: { organizationId } }),
        prisma.idempotencyRecord.count({ where: { organizationId } })
      ])
    ).resolves.toEqual([1, 1, 1, 1]);

    await expect(
      executeIdempotentKernelCommand(prisma, {
        ...command,
        request: { name: "Different request" }
      })
    ).rejects.toBeInstanceOf(IdempotencyConflictError);
  });

  it("rolls back every kernel record when the command fails", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);

    await expect(
      executeIdempotentKernelCommand(prisma, {
        tenant: context,
        scope: "organization.rename",
        idempotencyKey: randomUUID(),
        request: { name: "Must roll back" },
        responseStatus: 200,
        audit: {
          action: "organization.renamed",
          resourceType: "organization",
          resourceId: organizationId
        },
        revision: {
          entityType: "organization",
          entityId: organizationId,
          entityVersion: 2,
          payloadHash: canonicalJsonHash({ name: "Must roll back" })
        },
        event: {
          source: "/omnicommerce/platform",
          type: "com.omnicommerce.organization.renamed.v1",
          subject: `organization/${organizationId}`,
          aggregateType: "organization",
          aggregateId: organizationId,
          aggregateVersion: 2,
          classification: "INTERNAL",
          payload: { organizationId }
        },
        execute: async (transaction) => {
          await transaction.organization.update({
            where: { id: organizationId },
            data: { name: "Must roll back" }
          });
          throw new Error("synthetic command failure");
        }
      })
    ).rejects.toThrow("synthetic command failure");

    await expect(
      prisma.organization.findUniqueOrThrow({ where: { id: organizationId } })
    ).resolves.not.toMatchObject({ name: "Must roll back" });
    await expect(
      Promise.all([
        prisma.auditEvent.count({ where: { organizationId } }),
        prisma.entityRevision.count({ where: { organizationId } }),
        prisma.outboxEvent.count({ where: { organizationId } }),
        prisma.idempotencyRecord.count({ where: { organizationId } })
      ])
    ).resolves.toEqual([0, 0, 0, 0]);
  });

  it("rolls back multiple kernel records when a later record fails", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const duplicateEventId = randomUUID();

    await expect(
      executeIdempotentKernelCommand(prisma, {
        tenant: context,
        scope: "organization.multi-record-rollback",
        idempotencyKey: randomUUID(),
        request: { name: "Must roll back multiple records" },
        responseStatus: 200,
        audit: [
          {
            action: "organization.multi.first",
            resourceType: "organization",
            resourceId: organizationId
          },
          {
            action: "organization.multi.second",
            resourceType: "organization",
            resourceId: organizationId
          }
        ],
        revision: [
          {
            entityType: "organization",
            entityId: organizationId,
            entityVersion: 2,
            payloadHash: canonicalJsonHash({ step: 1 })
          },
          {
            entityType: "organization",
            entityId: organizationId,
            entityVersion: 3,
            payloadHash: canonicalJsonHash({ step: 2 })
          }
        ],
        event: [
          {
            id: duplicateEventId,
            source: "/omnicommerce/platform",
            type: "com.omnicommerce.organization.multi.first.v1",
            subject: `organization/${organizationId}`,
            aggregateType: "organization",
            aggregateId: organizationId,
            aggregateVersion: 2,
            classification: "INTERNAL",
            payload: { organizationId, step: 1 }
          },
          {
            id: duplicateEventId,
            source: "/omnicommerce/platform",
            type: "com.omnicommerce.organization.multi.second.v1",
            subject: `organization/${organizationId}`,
            aggregateType: "organization",
            aggregateId: organizationId,
            aggregateVersion: 3,
            classification: "INTERNAL",
            payload: { organizationId, step: 2 }
          }
        ],
        execute: async (transaction) => {
          await transaction.organization.update({
            where: { id: organizationId },
            data: {
              name: "Must roll back multiple records",
              rowVersion: { increment: 1 }
            }
          });
          return { organizationId, version: 2 };
        }
      })
    ).rejects.toMatchObject({ code: "P2002" });

    await expect(
      prisma.organization.findUniqueOrThrow({ where: { id: organizationId } })
    ).resolves.not.toMatchObject({
      name: "Must roll back multiple records"
    });
    await expect(
      Promise.all([
        prisma.auditEvent.count({ where: { organizationId } }),
        prisma.entityRevision.count({ where: { organizationId } }),
        prisma.outboxEvent.count({ where: { organizationId } }),
        prisma.idempotencyRecord.count({ where: { organizationId } })
      ])
    ).resolves.toEqual([0, 0, 0, 0]);
  });

  it("deduplicates inbox delivery and rejects payload conflicts", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const eventId = randomUUID();
    let sideEffects = 0;
    const handler = async (
      transaction: Prisma.TransactionClient
    ): Promise<void> => {
      sideEffects += 1;
      await transaction.organization.update({
        where: { id: organizationId },
        data: { rowVersion: { increment: 1 } }
      });
    };

    await expect(
      consumeInboxMessage(
        prisma,
        {
          tenant: context,
          consumerName: "cw004a.synthetic",
          eventId,
          payload: { aggregateId: organizationId }
        },
        handler
      )
    ).resolves.toEqual({ duplicate: false });
    await expect(
      consumeInboxMessage(
        prisma,
        {
          tenant: context,
          consumerName: "cw004a.synthetic",
          eventId,
          payload: { aggregateId: organizationId }
        },
        handler
      )
    ).resolves.toEqual({ duplicate: true });
    expect(sideEffects).toBe(1);

    await expect(
      consumeInboxMessage(
        prisma,
        {
          tenant: context,
          consumerName: "cw004a.synthetic",
          eventId,
          payload: { aggregateId: randomUUID() }
        },
        handler
      )
    ).rejects.toBeInstanceOf(InboxPayloadConflictError);
  });

  it("tolerates at-least-once outbox delivery without duplicate side effects", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const eventId = randomUUID();
    await withTenantTransaction(prisma, context, (transaction) =>
      transaction.outboxEvent.create({
        data: {
          id: eventId,
          organizationId,
          source: "/omnicommerce/platform",
          eventType: "com.omnicommerce.synthetic.v1",
          subject: `organization/${organizationId}`,
          aggregateType: "organization",
          aggregateId: organizationId,
          aggregateVersion: 1,
          payload: { organizationId },
          classification: "INTERNAL",
          correlationId: context.correlationId,
          // Keep this test deterministic when immutable CW-004B synthetic
          // history leaves more than one dispatcher batch in the dev DB.
          occurredAt: new Date(0),
          availableAt: new Date(0)
        }
      })
    );
    const crashedWorker = `outbox-crash-${randomUUID()}`;
    const claimed = await claimOutboxEvents(prisma, crashedWorker, 100, 30);
    expect(claimed).toContainEqual(
      expect.objectContaining({ eventId, organizationId })
    );

    let sideEffects = 0;
    const consume = async (): Promise<void> => {
      await consumeInboxMessage(
        prisma,
        {
          tenant: context,
          consumerName: "cw004a.outbox.synthetic",
          eventId,
          payload: { organizationId }
        },
        () => {
          sideEffects += 1;
          return Promise.resolve();
        }
      );
    };
    await consume();
    await prisma.outboxEvent.update({
      where: { id: eventId },
      data: { leaseUntil: new Date(Date.now() - 1_000) }
    });

    await dispatchOutboxBatch(
      prisma,
      `outbox-recovery-${randomUUID()}`,
      async (event) => {
        if (event.id === eventId) {
          await consume();
        }
      },
      { batchSize: 100, leaseSeconds: 30 }
    );
    expect(sideEffects).toBe(1);
    await expect(
      prisma.outboxEvent.findUniqueOrThrow({ where: { id: eventId } })
    ).resolves.toMatchObject({ status: "PUBLISHED" });
  });
});

describe("CW-004A durable background jobs", () => {
  it("allows only one concurrent worker to claim a job", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const job = await withTenantTransaction(prisma, context, (transaction) =>
      enqueueBackgroundJob(transaction, {
        organizationId,
        jobType: "platform.synthetic.noop",
        idempotencyKey: randomUUID(),
        payload: { synthetic: true },
        priority: 0,
        correlationId: context.correlationId
      })
    );

    const [left, right] = await Promise.all([
      claimBackgroundJobs(prisma, `worker-left-${randomUUID()}`, 1, 30),
      claimBackgroundJobs(prisma, `worker-right-${randomUUID()}`, 1, 30)
    ]);
    expect(
      [...left, ...right].filter((claim) => claim.jobId === job.id)
    ).toHaveLength(1);
  });

  it("reclaims an expired lease after a worker crash", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const firstWorker = `crashed-${randomUUID()}`;
    const secondWorker = `recovery-${randomUUID()}`;
    const job = await withTenantTransaction(prisma, context, (transaction) =>
      enqueueBackgroundJob(transaction, {
        organizationId,
        jobType: "platform.synthetic.noop",
        idempotencyKey: randomUUID(),
        payload: { crashRecovery: true },
        priority: 0,
        correlationId: context.correlationId
      })
    );
    await claimBackgroundJobs(prisma, firstWorker, 1, 30);
    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: { leaseUntil: new Date(Date.now() - 1_000) }
    });

    const recovered = await claimBackgroundJobs(prisma, secondWorker, 1, 30);
    expect(recovered).toContainEqual(
      expect.objectContaining({ jobId: job.id, attemptNo: 2 })
    );
    await expect(
      prisma.jobAttempt.count({
        where: { organizationId, jobId: job.id }
      })
    ).resolves.toBe(2);
  });

  it("extends a live lease with heartbeat and records successful completion", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const workerId = `heartbeat-${randomUUID()}`;
    const job = await withTenantTransaction(prisma, context, (transaction) =>
      enqueueBackgroundJob(transaction, {
        organizationId,
        jobType: "platform.synthetic.noop",
        idempotencyKey: randomUUID(),
        payload: { heartbeat: true },
        priority: 0,
        correlationId: context.correlationId
      })
    );
    await claimBackgroundJobs(prisma, workerId, 1, 30);
    const claimed = await loadClaimedBackgroundJob(
      prisma,
      context,
      job.id,
      workerId
    );
    const initialLease = claimed.leaseUntil;
    await startBackgroundJob(prisma, context, claimed, workerId);
    await heartbeatBackgroundJob(
      prisma,
      context,
      job.id,
      workerId,
      60
    );
    const heartbeating = await loadClaimedBackgroundJob(
      prisma,
      context,
      job.id,
      workerId
    );
    expect(heartbeating.leaseUntil?.getTime()).toBeGreaterThan(
      initialLease?.getTime() ?? 0
    );
    await completeBackgroundJob(
      prisma,
      context,
      job.id,
      workerId
    );
    const completed = await prisma.backgroundJob.findUniqueOrThrow({
      where: { id: job.id }
    });
    expect(completed.status).toBe("SUCCEEDED");
    expect(completed.completedAt).toBeInstanceOf(Date);
    const attempt = await prisma.jobAttempt.findFirstOrThrow({
      where: { organizationId, jobId: job.id }
    });
    expect(attempt.outcome).toBe("SUCCEEDED");
    expect(attempt.finishedAt).toBeInstanceOf(Date);
  });

  it("retries transient failures and dead-letters permanent failures", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const workerId = `failure-${randomUUID()}`;
    const job = await withTenantTransaction(prisma, context, (transaction) =>
      enqueueBackgroundJob(transaction, {
        organizationId,
        jobType: "platform.synthetic.failure",
        idempotencyKey: randomUUID(),
        payload: { failure: true },
        priority: 0,
        maxAttempts: 3,
        correlationId: context.correlationId
      })
    );
    await claimBackgroundJobs(prisma, workerId, 1, 30);
    const claimed = await loadClaimedBackgroundJob(
      prisma,
      context,
      job.id,
      workerId
    );
    await startBackgroundJob(prisma, context, claimed, workerId);
    await expect(
      failBackgroundJob(
        prisma,
        context,
        job.id,
        workerId,
        {
          classification: "TRANSIENT",
          code: "SYNTHETIC_TEMPORARY",
          message: "synthetic temporary failure"
        },
        1,
        5
      )
    ).resolves.toBe("RETRY_WAIT");

    await prisma.backgroundJob.update({
      where: { id: job.id },
      data: { availableAt: new Date(Date.now() - 1_000) }
    });
    const secondWorker = `permanent-${randomUUID()}`;
    await claimBackgroundJobs(prisma, secondWorker, 1, 30);
    const secondClaim = await loadClaimedBackgroundJob(
      prisma,
      context,
      job.id,
      secondWorker
    );
    await startBackgroundJob(prisma, context, secondClaim, secondWorker);
    await expect(
      failBackgroundJob(prisma, context, job.id, secondWorker, {
        classification: "PERMANENT",
        code: "SYNTHETIC_PERMANENT",
        message: "synthetic permanent failure"
      })
    ).resolves.toBe("DEAD_LETTER");
    await expect(
      prisma.backgroundJob.findUniqueOrThrow({ where: { id: job.id } })
    ).resolves.toMatchObject({
      status: "DEAD_LETTER",
      attemptCount: 2,
      lastErrorClass: "PERMANENT"
    });
  });

  it("dead-letters a transient failure at the maximum attempt", async () => {
    const organizationId = await createOrganization();
    const context = tenant(organizationId);
    const workerId = `max-attempt-${randomUUID()}`;
    const job = await withTenantTransaction(prisma, context, (transaction) =>
      enqueueBackgroundJob(transaction, {
        organizationId,
        jobType: "platform.synthetic.failure",
        idempotencyKey: randomUUID(),
        payload: { failure: true },
        priority: 0,
        maxAttempts: 1,
        correlationId: context.correlationId
      })
    );
    await claimBackgroundJobs(prisma, workerId, 1, 30);
    const claimed = await loadClaimedBackgroundJob(
      prisma,
      context,
      job.id,
      workerId
    );
    await startBackgroundJob(prisma, context, claimed, workerId);
    await expect(
      failBackgroundJob(prisma, context, job.id, workerId, {
        classification: "TRANSIENT",
        code: "SYNTHETIC_TEMPORARY",
        message: "synthetic temporary failure"
      })
    ).resolves.toBe("DEAD_LETTER");
    await expect(
      loadClaimedBackgroundJob(prisma, context, job.id, workerId)
    ).rejects.toBeInstanceOf(BackgroundJobLeaseError);
  });
});
