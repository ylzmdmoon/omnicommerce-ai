import type { Server } from "node:http";

import type { INestApplication } from "@nestjs/common";
import type { SystemInfoResponse } from "@omnicommerce/contracts";
import { Test } from "@nestjs/testing";
import { TEST_CORRELATION_ID } from "@omnicommerce/test-fixtures";
import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { AppModule } from "../src/app.module.js";
import { DependencyHealthService } from "../src/dependency-health.service.js";

describe("system endpoints", () => {
  let app: INestApplication;

  beforeEach(async () => {
    process.env.NODE_ENV = "test";
    process.env.DATABASE_URL = "postgresql://user:password@localhost:5432/database";
    process.env.REDIS_URL = "redis://localhost:6379";
    process.env.MINIO_ENDPOINT = "http://localhost:9000";
    process.env.MINIO_BUCKET = "test";
    process.env.MINIO_APP_ACCESS_KEY = "test-app";
    process.env.MINIO_APP_SECRET_KEY = "test-app-secret";
    process.env.AUTH_JWT_SECRET =
      "test-placeholder-secret-with-32-characters";
    process.env.AUTH_REFRESH_COOKIE_SECURE = "false";

    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(DependencyHealthService)
      .useValue({
        check: vi.fn().mockResolvedValue({
          database: "ok",
          redis: "ok",
          objectStorage: "ok"
        })
      })
      .compile();

    app = module.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it("serves liveness and propagates correlation ID", async () => {
    const server = app.getHttpServer() as Server;
    const response = await request(server)
      .get("/health/live")
      .set("x-correlation-id", TEST_CORRELATION_ID)
      .expect(200);

    expect(response.headers["x-correlation-id"]).toBe(TEST_CORRELATION_ID);
    expect(response.body).toEqual({
      status: "ok",
      checks: { process: "ok" }
    });
  });

  it("serves readiness and versioned system info", async () => {
    const server = app.getHttpServer() as Server;
    await request(server).get("/health/ready").expect(200);
    const response = await request(server)
      .get("/api/v1/system/info")
      .set("x-correlation-id", TEST_CORRELATION_ID)
      .expect(200);

    const body = response.body as SystemInfoResponse;
    expect(body.meta.correlationId).toBe(TEST_CORRELATION_ID);
    expect(body.data.environment).toBe("test");
  });
});
