import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type BackgroundJob,
  type PrismaClient
} from "@prisma/client";

import {
  assertExpectedAggregateVersion,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

export interface BackgroundJobInput {
  id?: string;
  organizationId: string;
  jobType: string;
  idempotencyKey: string;
  payload: Prisma.InputJsonValue;
  payloadRef?: string;
  priority?: number;
  availableAt?: Date;
  maxAttempts?: number;
  correlationId: string;
  causationId?: string;
}

export interface ClaimedBackgroundJob {
  jobId: string;
  organizationId: string;
  attemptNo: number;
}

export interface BackgroundJobFailure {
  classification: "TRANSIENT" | "PERMANENT";
  code: string;
  message: string;
}

export class BackgroundJobLeaseError extends Error {
  constructor() {
    super("Background job lease is no longer owned by this worker");
    this.name = "BackgroundJobLeaseError";
  }
}

export function retryDelaySeconds(
  attemptNo: number,
  baseSeconds = 5,
  maximumSeconds = 300
): number {
  if (!Number.isSafeInteger(attemptNo) || attemptNo < 1) {
    throw new Error("Attempt number must be a positive safe integer");
  }
  return Math.min(maximumSeconds, baseSeconds * 2 ** (attemptNo - 1));
}

export async function enqueueBackgroundJob(
  transaction: Prisma.TransactionClient,
  input: BackgroundJobInput
): Promise<BackgroundJob> {
  return transaction.backgroundJob.upsert({
    where: {
      organizationId_idempotencyKey: {
        organizationId: input.organizationId,
        idempotencyKey: input.idempotencyKey
      }
    },
    create: {
      ...(input.id === undefined ? {} : { id: input.id }),
      organizationId: input.organizationId,
      jobType: input.jobType,
      idempotencyKey: input.idempotencyKey,
      payload: input.payload,
      priority: input.priority ?? 100,
      maxAttempts: input.maxAttempts ?? 5,
      correlationId: input.correlationId,
      ...(input.payloadRef === undefined
        ? {}
        : { payloadRef: input.payloadRef }),
      ...(input.availableAt === undefined
        ? {}
        : { availableAt: input.availableAt }),
      ...(input.causationId === undefined
        ? {}
        : { causationId: input.causationId })
    },
    update: {}
  });
}

export async function claimBackgroundJobs(
  prisma: PrismaClient,
  workerId: string,
  batchSize = 10,
  leaseSeconds = 30
): Promise<ClaimedBackgroundJob[]> {
  return prisma.$queryRaw<ClaimedBackgroundJob[]>`
    SELECT
      job_id AS "jobId",
      organization_id AS "organizationId",
      attempt_no AS "attemptNo"
    FROM platform_claim_background_jobs(
      ${workerId},
      CAST(${batchSize} AS INTEGER),
      CAST(${leaseSeconds} AS INTEGER)
    )
  `;
}

export async function loadClaimedBackgroundJob(
  prisma: PrismaClient,
  tenant: TenantContext,
  jobId: string,
  workerId: string
): Promise<BackgroundJob> {
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const now = new Date();
    const job = await transaction.backgroundJob.findFirst({
      where: {
        id: jobId,
        organizationId: tenant.organizationId,
        leaseOwner: workerId,
        leaseUntil: { gt: now },
        status: { in: ["LEASED", "RUNNING"] }
      }
    });
    if (job === null) {
      throw new BackgroundJobLeaseError();
    }
    return job;
  });
}

export async function startBackgroundJob(
  prisma: PrismaClient,
  tenant: TenantContext,
  job: BackgroundJob,
  workerId: string
): Promise<void> {
  await withTenantTransaction(prisma, tenant, async (transaction) => {
    const now = new Date();
    const updated = await transaction.backgroundJob.updateMany({
      where: {
        id: job.id,
        organizationId: tenant.organizationId,
        status: "LEASED",
        leaseOwner: workerId,
        leaseUntil: { gt: now },
        rowVersion: job.rowVersion
      },
      data: {
        status: "RUNNING",
        rowVersion: { increment: 1 }
      }
    });
    try {
      assertExpectedAggregateVersion(updated.count);
    } catch (error) {
      if (error instanceof OptimisticConcurrencyError) {
        throw new BackgroundJobLeaseError();
      }
      throw error;
    }
  });
}

export async function heartbeatBackgroundJob(
  prisma: PrismaClient,
  tenant: TenantContext,
  jobId: string,
  workerId: string,
  leaseSeconds = 30
): Promise<void> {
  await withTenantTransaction(prisma, tenant, async (transaction) => {
    const heartbeatAt = new Date();
    const updated = await transaction.backgroundJob.updateMany({
      where: {
        id: jobId,
        organizationId: tenant.organizationId,
        status: { in: ["LEASED", "RUNNING"] },
        leaseOwner: workerId,
        leaseUntil: { gt: heartbeatAt }
      },
      data: {
        heartbeatAt,
        leaseUntil: new Date(heartbeatAt.getTime() + leaseSeconds * 1000),
        rowVersion: { increment: 1 }
      }
    });
    if (updated.count !== 1) {
      throw new BackgroundJobLeaseError();
    }
    await transaction.jobAttempt.updateMany({
      where: {
        jobId,
        organizationId: tenant.organizationId,
        workerId,
        outcome: "RUNNING"
      },
      data: { heartbeatAt }
    });
  });
}

export async function completeBackgroundJob(
  prisma: PrismaClient,
  tenant: TenantContext,
  jobId: string,
  workerId: string
): Promise<void> {
  await withTenantTransaction(prisma, tenant, async (transaction) => {
    const finishedAt = new Date();
    const updated = await transaction.backgroundJob.updateMany({
      where: {
        id: jobId,
        organizationId: tenant.organizationId,
        status: "RUNNING",
        leaseOwner: workerId,
        leaseUntil: { gt: finishedAt }
      },
      data: {
        status: "SUCCEEDED",
        leaseOwner: null,
        leaseUntil: null,
        completedAt: finishedAt,
        rowVersion: { increment: 1 }
      }
    });
    if (updated.count !== 1) {
      throw new BackgroundJobLeaseError();
    }
    await transaction.jobAttempt.updateMany({
      where: {
        jobId,
        organizationId: tenant.organizationId,
        workerId,
        outcome: "RUNNING"
      },
      data: {
        outcome: "SUCCEEDED",
        finishedAt
      }
    });
  });
}

export async function failBackgroundJob(
  prisma: PrismaClient,
  tenant: TenantContext,
  jobId: string,
  workerId: string,
  failure: BackgroundJobFailure,
  baseRetrySeconds = 5,
  maximumRetrySeconds = 300
): Promise<"RETRY_WAIT" | "DEAD_LETTER"> {
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const now = new Date();
    const job = await transaction.backgroundJob.findFirst({
      where: {
        id: jobId,
        organizationId: tenant.organizationId,
        status: { in: ["LEASED", "RUNNING"] },
        leaseOwner: workerId,
        leaseUntil: { gt: now }
      }
    });
    if (job === null) {
      throw new BackgroundJobLeaseError();
    }

    const deadLetter =
      failure.classification === "PERMANENT" ||
      job.attemptCount >= job.maxAttempts;
    const status = deadLetter ? "DEAD_LETTER" : "RETRY_WAIT";
    const finishedAt = new Date();
    const updated = await transaction.backgroundJob.updateMany({
      where: {
        id: job.id,
        organizationId: tenant.organizationId,
        leaseOwner: workerId,
        rowVersion: job.rowVersion
      },
      data: {
        status,
        availableAt: deadLetter
          ? job.availableAt
          : new Date(
              finishedAt.getTime() +
                retryDelaySeconds(
                  job.attemptCount,
                  baseRetrySeconds,
                  maximumRetrySeconds
                ) *
                  1000
            ),
        leaseOwner: null,
        leaseUntil: null,
        completedAt: deadLetter ? finishedAt : null,
        lastErrorClass: failure.classification,
        lastErrorCode: failure.code,
        lastErrorMessage: failure.message.slice(0, 1024),
        rowVersion: { increment: 1 }
      }
    });
    if (updated.count !== 1) {
      throw new BackgroundJobLeaseError();
    }
    await transaction.jobAttempt.updateMany({
      where: {
        jobId: job.id,
        organizationId: tenant.organizationId,
        workerId,
        outcome: "RUNNING"
      },
      data: {
        outcome: deadLetter
          ? failure.classification === "PERMANENT"
            ? "PERMANENT_FAILURE"
            : "DEAD_LETTER"
          : "RETRY_SCHEDULED",
        errorClass: failure.classification,
        errorCode: failure.code,
        finishedAt
      }
    });
    return status;
  });
}
