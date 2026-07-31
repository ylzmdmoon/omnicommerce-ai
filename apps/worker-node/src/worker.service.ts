import { hostname } from "node:os";
import { randomUUID } from "node:crypto";

import {
  Inject,
  Injectable,
  type OnModuleDestroy,
  type OnModuleInit
} from "@nestjs/common";
import type { WorkerConfig } from "@omnicommerce/config";
import { MinioObjectStore } from "@omnicommerce/assets";
import {
  claimBackgroundJobs,
  completeBackgroundJob,
  dispatchOutboxBatch,
  failBackgroundJob,
  heartbeatBackgroundJob,
  loadClaimedBackgroundJob,
  PrismaClient,
  startBackgroundJob
} from "@omnicommerce/database";
import {
  createLogger,
  runWithCorrelation
} from "@omnicommerce/observability";
import { Redis } from "ioredis";

import { WORKER_CONFIG } from "./config.js";
import {
  AssetJobHandlers,
  failImportBatchAfterDeadLetter,
  PermanentAssetJobError,
} from "./asset-job-handlers.js";
import { KnowledgeJobHandlers } from "./knowledge-job-handlers.js";

export interface WorkerChecks extends Record<string, string> {
  process: string;
  database: string;
  redis: string;
  queue: string;
}

@Injectable()
export class WorkerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = createLogger("worker-node");
  private readonly redis: Redis;
  private readonly prisma: PrismaClient;
  private readonly assetJobs: AssetJobHandlers;
  private readonly knowledgeJobs: KnowledgeJobHandlers;
  private readonly workerId = `${hostname()}:${process.pid}:${randomUUID()}`;
  private pollTimer: NodeJS.Timeout | undefined;
  private pollPromise: Promise<void> | undefined;
  private stopping = false;
  private queueReady = false;

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {
    this.redis = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      connectTimeout: 2_000
    });
    this.prisma = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
    this.assetJobs = new AssetJobHandlers(
      this.prisma,
      new MinioObjectStore({
        endpoint: config.MINIO_ENDPOINT,
        bucket: config.MINIO_BUCKET,
        accessKey: config.MINIO_APP_ACCESS_KEY,
        secretKey: config.MINIO_APP_SECRET_KEY
      })
    );
    this.knowledgeJobs = new KnowledgeJobHandlers(this.prisma);
  }

  async onModuleInit(): Promise<void> {
    await this.prisma.$queryRaw`SELECT 1`;
    this.queueReady = true;
    this.pollTimer = setInterval(() => {
      this.startPoll();
    }, this.config.PLATFORM_WORKER_POLL_MS);
    this.pollTimer.unref();
    this.startPoll();
    this.logger.info(
      { workerId: this.workerId },
      "durable PostgreSQL worker ready"
    );
  }

  async onModuleDestroy(): Promise<void> {
    this.stopping = true;
    if (this.pollTimer !== undefined) {
      clearInterval(this.pollTimer);
    }
    await this.pollPromise;
    await this.prisma.$disconnect();
    this.redis.disconnect();
  }

  async health(): Promise<WorkerChecks> {
    const [database, redis] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis()
    ]);
    return {
      process: "ok",
      database,
      redis,
      queue: this.queueReady ? "ok" : "unavailable"
    };
  }

  private startPoll(): void {
    if (this.pollPromise !== undefined || this.stopping) {
      return;
    }
    const current = this.poll();
    this.pollPromise = current;
    void current.finally(() => {
      if (this.pollPromise === current) {
        this.pollPromise = undefined;
      }
    });
  }

  private async poll(): Promise<void> {
    try {
      await Promise.all([this.processJobs(), this.dispatchEvents()]);
      this.queueReady = true;
    } catch (error) {
      this.queueReady = false;
      this.logger.error({ err: error }, "durable worker poll failed");
    }
  }

  private async processJobs(): Promise<void> {
    const claims = await claimBackgroundJobs(
      this.prisma,
      this.workerId,
      this.config.PLATFORM_JOB_BATCH_SIZE,
      this.config.PLATFORM_JOB_LEASE_SECONDS
    );
    await Promise.all(claims.map(async (claim) => this.processJob(claim)));
  }

  private async processJob(claim: {
    jobId: string;
    organizationId: string;
  }): Promise<void> {
    const tenant = {
      organizationId: claim.organizationId,
      actorId: null,
      correlationId: claim.jobId
    };
    const job = await loadClaimedBackgroundJob(
      this.prisma,
      tenant,
      claim.jobId,
      this.workerId
    );

    await runWithCorrelation(job.correlationId, async () => {
      let heartbeat: NodeJS.Timeout | undefined;
      try {
        await startBackgroundJob(this.prisma, tenant, job, this.workerId);
        heartbeat = setInterval(() => {
          void heartbeatBackgroundJob(
            this.prisma,
            tenant,
            job.id,
            this.workerId,
            this.config.PLATFORM_JOB_LEASE_SECONDS
          ).catch((error: unknown) => {
            this.logger.error(
              { err: error, jobId: job.id, jobType: job.jobType },
              "background job heartbeat failed"
            );
          });
        }, this.config.PLATFORM_JOB_HEARTBEAT_SECONDS * 1000);
        heartbeat.unref();

        const reconciliation =
          job.jobType === "knowledge.evidence.expire"
            ? await this.knowledgeJobs.execute(job, tenant).then(() => undefined)
            : await this.assetJobs.execute(job, tenant);
        if (reconciliation !== undefined) {
          this.logger.info(
            {
              jobId: job.id,
              missingObjectCount:
                reconciliation.missingStorageObjectIds.length,
              orphanObjectCount:
                reconciliation.orphanObjectVersionIds.length
            },
            "storage reconciliation completed without destructive cleanup"
          );
        }
        await completeBackgroundJob(
          this.prisma,
          tenant,
          job.id,
          this.workerId
        );
        this.logger.info(
          { jobId: job.id, jobType: job.jobType },
          "background job completed"
        );
      } catch (error) {
        const permanent = error instanceof PermanentAssetJobError;
        const failure = {
          classification: permanent
            ? ("PERMANENT" as const)
            : ("TRANSIENT" as const),
          code: permanent ? error.code : "JOB_HANDLER_FAILED",
          message:
            error instanceof Error ? error.message : "Unknown worker error"
        };
        const jobDisposition = await failBackgroundJob(
          this.prisma,
          tenant,
          job.id,
          this.workerId,
          failure,
          this.config.PLATFORM_RETRY_BASE_SECONDS,
          this.config.PLATFORM_RETRY_MAX_SECONDS
        );
        await failImportBatchAfterDeadLetter(
          this.prisma,
          tenant,
          job,
          jobDisposition,
          failure
        );
        this.logger.error(
          {
            jobId: job.id,
            jobType: job.jobType,
            errorCode: failure.code
          },
          permanent
            ? "background job moved to dead letter"
            : "background job failed and will follow retry policy"
        );
      } finally {
        if (heartbeat !== undefined) {
          clearInterval(heartbeat);
        }
      }
    });
  }

  private async dispatchEvents(): Promise<void> {
    await dispatchOutboxBatch(
      this.prisma,
      this.workerId,
      (event) => {
        this.logger.info(
          {
            eventId: event.id,
            eventType: event.type,
            subject: event.subject,
            aggregateVersion: event.aggregateversion,
            classification: event.classification
          },
          "integration event dispatched to internal stub"
        );
        return Promise.resolve();
      },
      {
        batchSize: this.config.PLATFORM_OUTBOX_BATCH_SIZE,
        leaseSeconds: this.config.PLATFORM_JOB_LEASE_SECONDS,
        maxAttempts: this.config.PLATFORM_JOB_MAX_ATTEMPTS,
        baseRetrySeconds: this.config.PLATFORM_RETRY_BASE_SECONDS,
        maximumRetrySeconds: this.config.PLATFORM_RETRY_MAX_SECONDS
      }
    );
  }

  private async checkDatabase(): Promise<string> {
    try {
      await this.prisma.$queryRaw`SELECT 1`;
      return "ok";
    } catch {
      return "unavailable";
    }
  }

  private async checkRedis(): Promise<string> {
    try {
      if (this.redis.status === "wait") {
        await this.redis.connect();
      }
      return (await this.redis.ping()) === "PONG" ? "ok" : "unavailable";
    } catch {
      return "unavailable";
    }
  }
}
