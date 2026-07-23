import { createHash } from "node:crypto";

import {
  Inject,
  Injectable,
  type OnModuleDestroy
} from "@nestjs/common";
import type { ApiConfig } from "@omnicommerce/config";
import { Redis } from "ioredis";

import { API_CONFIG } from "../config.js";
import type { RequestMetadata } from "./auth.types.js";

@Injectable()
export class LoginThrottleService implements OnModuleDestroy {
  private readonly redis: Redis;

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {
    this.redis = new Redis(config.REDIS_URL, {
      lazyConnect: true,
      maxRetriesPerRequest: 1
    });
  }

  async isBlocked(
    organizationId: string,
    emailNormalized: string,
    metadata: RequestMetadata
  ): Promise<boolean> {
    const failures = await this.redis.get(
      this.key(organizationId, emailNormalized, metadata)
    );
    return Number(failures ?? "0") >= this.config.AUTH_LOGIN_MAX_FAILURES;
  }

  async recordFailure(
    organizationId: string,
    emailNormalized: string,
    metadata: RequestMetadata
  ): Promise<void> {
    const key = this.key(organizationId, emailNormalized, metadata);
    const failures = await this.redis.incr(key);
    if (failures === 1) {
      await this.redis.expire(
        key,
        this.config.AUTH_LOGIN_WINDOW_SECONDS
      );
    }
  }

  async clear(
    organizationId: string,
    emailNormalized: string,
    metadata: RequestMetadata
  ): Promise<void> {
    await this.redis.del(
      this.key(organizationId, emailNormalized, metadata)
    );
  }

  async onModuleDestroy(): Promise<void> {
    if (this.redis.status === "wait" || this.redis.status === "end") {
      this.redis.disconnect();
      return;
    }
    try {
      await this.redis.quit();
    } catch {
      this.redis.disconnect();
    }
  }

  private key(
    organizationId: string,
    emailNormalized: string,
    metadata: RequestMetadata
  ): string {
    const fingerprint = createHash("sha256")
      .update(
        `${organizationId}\u0000${emailNormalized}\u0000${metadata.sourceIp ?? "unknown"}`,
        "utf8"
      )
      .digest("hex");
    return `auth:login-failures:${fingerprint}`;
  }
}
