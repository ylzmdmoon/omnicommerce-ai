import { Inject, Injectable, type OnModuleDestroy } from "@nestjs/common";
import type { ApiConfig } from "@omnicommerce/config";
import { PrismaClient } from "@omnicommerce/database";
import { Redis } from "ioredis";

import { API_CONFIG } from "./config.js";

export interface DependencyChecks extends Record<string, string> {
  database: string;
  redis: string;
  objectStorage: string;
}

@Injectable()
export class DependencyHealthService implements OnModuleDestroy {
  private readonly prisma: PrismaClient;
  private readonly redis: Redis;

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {
    this.prisma = new PrismaClient({ datasourceUrl: config.DATABASE_URL });
    this.redis = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      enableOfflineQueue: false,
      maxRetriesPerRequest: 1,
      connectTimeout: 2_000
    });
  }

  async check(): Promise<DependencyChecks> {
    const [database, redis, objectStorage] = await Promise.all([
      this.checkDatabase(),
      this.checkRedis(),
      this.checkObjectStorage()
    ]);
    return { database, redis, objectStorage };
  }

  async onModuleDestroy(): Promise<void> {
    await this.prisma.$disconnect();
    if (this.redis.status !== "end") {
      this.redis.disconnect();
    }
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

  private async checkObjectStorage(): Promise<string> {
    try {
      const response = await fetch(
        new URL("/minio/health/ready", this.config.MINIO_ENDPOINT),
        { signal: AbortSignal.timeout(2_000) }
      );
      return response.ok ? "ok" : "unavailable";
    } catch {
      return "unavailable";
    }
  }
}
