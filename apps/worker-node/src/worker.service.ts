import { Inject, Injectable, type OnModuleDestroy, type OnModuleInit } from "@nestjs/common";
import type { WorkerConfig } from "@omnicommerce/config";
import { PrismaClient } from "@omnicommerce/database";
import {
  createLogger,
  normalizeCorrelationId,
  runWithCorrelation
} from "@omnicommerce/observability";
import { type Job, Worker } from "bullmq";
import { Redis } from "ioredis";

import { WORKER_CONFIG } from "./config.js";

interface SystemJobData {
  correlationId?: string;
}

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
  private worker: Worker<SystemJobData> | undefined;
  private queueReady = false;

  constructor(@Inject(WORKER_CONFIG) private readonly config: WorkerConfig) {
    this.redis = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: null,
      connectTimeout: 2_000
    });
    this.prisma = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
  }

  async onModuleInit(): Promise<void> {
    this.worker = new Worker<SystemJobData>(
      "system",
      async (job) => this.process(job),
      {
        connection: this.redis,
        concurrency: 2,
        autorun: true
      }
    );
    this.worker.on("error", (error) => {
      this.queueReady = false;
      this.logger.error({ err: error }, "queue worker error");
    });
    await this.worker.waitUntilReady();
    this.queueReady = true;
    this.logger.info("node worker ready");
  }

  async onModuleDestroy(): Promise<void> {
    await this.worker?.close();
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

  private process(job: Job<SystemJobData>): Promise<{ acknowledged: true }> {
    const correlationId = normalizeCorrelationId(job.data.correlationId);
    return Promise.resolve(
      runWithCorrelation(correlationId, () => {
        this.logger.info({ jobId: job.id, jobName: job.name }, "job acknowledged");
        return { acknowledged: true };
      })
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
