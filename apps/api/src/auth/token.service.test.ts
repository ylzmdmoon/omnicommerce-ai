import { randomUUID } from "node:crypto";

import { loadApiConfig } from "@omnicommerce/config";
import { decodeJwt, decodeProtectedHeader } from "jose";
import { describe, expect, it } from "vitest";

import { TokenService } from "./token.service.js";

function tokenService(): TokenService {
  return new TokenService(
    loadApiConfig({
      NODE_ENV: "test",
      DATABASE_URL: "postgresql://user:password@localhost:5432/database",
      REDIS_URL: "redis://localhost:6379",
      MINIO_ENDPOINT: "http://localhost:9000",
      MINIO_BUCKET: "test",
      MINIO_APP_ACCESS_KEY: "test-app",
      MINIO_APP_SECRET_KEY: "test-app-secret",
      AUTH_JWT_SECRET: "test-placeholder-secret-with-32-characters",
      AUTH_ACCESS_TOKEN_TTL_SECONDS: "60",
      AUTH_REFRESH_COOKIE_SECURE: "false"
    })
  );
}

describe("TokenService", () => {
  it("issues and verifies short-lived HS256 access tokens", async () => {
    const tokens = tokenService();
    const claims = {
      userId: randomUUID(),
      sessionId: randomUUID(),
      organizationId: randomUUID(),
      membershipId: randomUUID()
    };
    const token = await tokens.issueAccessToken(claims);
    const payload = decodeJwt(token);

    expect(decodeProtectedHeader(token).alg).toBe("HS256");
    expect((payload.exp ?? 0) - (payload.iat ?? 0)).toBe(60);
    await expect(tokens.verifyAccessToken(token)).resolves.toEqual(claims);
  });

  it("rejects a token signed by another key", async () => {
    const trusted = tokenService();
    const untrusted = new TokenService(
      loadApiConfig({
        NODE_ENV: "test",
        DATABASE_URL: "postgresql://user:password@localhost:5432/database",
        REDIS_URL: "redis://localhost:6379",
        MINIO_ENDPOINT: "http://localhost:9000",
        MINIO_BUCKET: "test",
        MINIO_APP_ACCESS_KEY: "test-app",
        MINIO_APP_SECRET_KEY: "test-app-secret",
        AUTH_JWT_SECRET: "another-test-placeholder-secret-32-chars",
        AUTH_REFRESH_COOKIE_SECURE: "false"
      })
    );
    const token = await untrusted.issueAccessToken({
      userId: randomUUID(),
      sessionId: randomUUID(),
      organizationId: randomUUID(),
      membershipId: randomUUID()
    });

    await expect(trusted.verifyAccessToken(token)).rejects.toBeDefined();
  });

  it("creates opaque refresh tokens and stores only deterministic hashes", () => {
    const tokens = tokenService();
    const sessionId = randomUUID();
    const token = tokens.createRefreshToken(sessionId);
    const tokenHash = tokens.hashRefreshToken(token);

    expect(tokens.refreshSessionId(token)).toBe(sessionId);
    expect(tokenHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(tokenHash).not.toContain(token);
    expect(tokens.refreshTokenMatches(token, tokenHash)).toBe(true);
    expect(tokens.refreshTokenMatches(`${token}x`, tokenHash)).toBe(false);
  });
});
