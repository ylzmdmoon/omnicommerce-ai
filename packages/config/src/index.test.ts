import { describe, expect, it } from "vitest";

import { loadApiConfig } from "./index.js";

describe("loadApiConfig", () => {
  it("rejects missing required configuration without exposing values", () => {
    expect(() => loadApiConfig({ NODE_ENV: "test" })).toThrow(
      "Invalid environment configuration"
    );
  });

  it("coerces the API port", () => {
    const config = loadApiConfig({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
      REDIS_URL: "redis://localhost:6379",
      MINIO_ENDPOINT: "http://localhost:9000",
      MINIO_BUCKET: "test",
      AUTH_JWT_SECRET: "test-placeholder-secret-with-32-characters",
      API_PORT: "4100"
    });

    expect(config.API_PORT).toBe(4100);
  });

  it("treats an empty optional commit as absent", () => {
    const config = loadApiConfig({
      NODE_ENV: "test",
      GIT_COMMIT: "",
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
      REDIS_URL: "redis://localhost:6379",
      MINIO_ENDPOINT: "http://localhost:9000",
      MINIO_BUCKET: "test",
      AUTH_JWT_SECRET: "test-placeholder-secret-with-32-characters"
    });

    expect(config.GIT_COMMIT).toBeUndefined();
  });

  it("rejects short JWT secrets", () => {
    expect(() =>
      loadApiConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://user:password@localhost:5432/database",
        REDIS_URL: "redis://localhost:6379",
        MINIO_ENDPOINT: "http://localhost:9000",
        MINIO_BUCKET: "test",
        AUTH_JWT_SECRET: "too-short"
      })
    ).toThrow("Invalid environment configuration");
  });

  it("defaults refresh cookies to Secure and SameSite=Strict", () => {
    const config = loadApiConfig({
      NODE_ENV: "production",
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
      REDIS_URL: "redis://localhost:6379",
      MINIO_ENDPOINT: "http://localhost:9000",
      MINIO_BUCKET: "test",
      AUTH_JWT_SECRET: "test-placeholder-secret-with-32-characters"
    });

    expect(config.AUTH_REFRESH_COOKIE_SECURE).toBe(true);
    expect(config.AUTH_REFRESH_COOKIE_SAME_SITE).toBe("strict");
  });
});
