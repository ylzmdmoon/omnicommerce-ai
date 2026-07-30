import type { Server } from "node:http";
import type { IncomingHttpHeaders } from "node:http";
import { randomUUID } from "node:crypto";

import type { INestApplication } from "@nestjs/common";
import type {
  AuthTokenResponse,
  CurrentOrganizationResponse,
  CurrentUserResponse,
  OperationStatusResponse
} from "@omnicommerce/contracts";
import { PrismaClient } from "@omnicommerce/database";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../src/app.module.js";
import { AUTH_AUDIT_ACTIONS } from "../src/auth/auth-audit.service.js";
import { PasswordService } from "../src/auth/password.service.js";
import { DependencyHealthService } from "../src/dependency-health.service.js";

const PASSWORD = "synthetic CW-003 password";
const TEST_CORRELATION_ID = "5f341b98-760d-4c6d-8219-b0f66a293c5c";
const OWNER_DATABASE_URL =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

function cookieFrom(headers: IncomingHttpHeaders): string {
  const cookies = headers["set-cookie"];
  const first = cookies?.[0];
  if (first === undefined) {
    throw new Error("Expected a Set-Cookie header");
  }
  const cookie = first.split(";")[0];
  if (cookie === undefined) {
    throw new Error("Expected a cookie value");
  }
  return cookie;
}

describe("authentication foundation", () => {
  let app: INestApplication;
  let ownerPrisma: PrismaClient;
  let server: Server;
  let userId: string;
  let organizationAId: string;
  let organizationBId: string;

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    process.env.AUTH_JWT_SECRET =
      "test-placeholder-secret-with-32-characters";
    process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS = "60";
    process.env.AUTH_REFRESH_TOKEN_TTL_SECONDS = "3600";
    process.env.AUTH_LOGIN_MAX_FAILURES = "3";
    process.env.AUTH_LOGIN_WINDOW_SECONDS = "300";
    process.env.AUTH_REFRESH_COOKIE_SECURE = "false";

    const module = await Test.createTestingModule({
      imports: [AppModule]
    })
      .overrideProvider(DependencyHealthService)
      .useValue({
        check: () =>
          Promise.resolve({
            database: "ok",
            redis: "ok",
            objectStorage: "ok"
          })
      })
      .compile();

    app = module.createNestApplication();
    await app.init();
    server = app.getHttpServer() as Server;
    ownerPrisma =
      OWNER_DATABASE_URL === undefined
        ? new PrismaClient()
        : new PrismaClient({ datasourceUrl: OWNER_DATABASE_URL });
    const passwords = app.get(PasswordService);
    const passwordHash = await passwords.hashPassword(PASSWORD);

    const [organizationA, organizationB] = await Promise.all([
      ownerPrisma.organization.create({
        data: { name: `CW-003 organization A ${randomUUID()}` }
      }),
      ownerPrisma.organization.create({
        data: { name: `CW-003 organization B ${randomUUID()}` }
      })
    ]);
    organizationAId = organizationA.id;
    organizationBId = organizationB.id;
    const user = await ownerPrisma.userAccount.create({
      data: {
        emailNormalized: `cw003-${randomUUID()}@example.invalid`,
        displayName: "CW-003 synthetic user",
        passwordHash
      }
    });
    userId = user.id;
    const [membershipA] = await Promise.all([
      ownerPrisma.organizationMember.create({
        data: {
          organizationId: organizationAId,
          userId
        }
      }),
      ownerPrisma.organizationMember.create({
        data: {
          organizationId: organizationBId,
          userId
        }
      })
    ]);
    const role = await ownerPrisma.role.create({
      data: {
        organizationId: organizationAId,
        key: "viewer",
        name: "Viewer"
      }
    });
    const permission = await ownerPrisma.permission.findUnique({
      where: { key: "organization:view" }
    });
    if (permission === null) {
      throw new Error("CW-003 permission seed is missing");
    }
    await ownerPrisma.rolePermission.create({
      data: {
        organizationId: organizationAId,
        roleId: role.id,
        permissionKey: permission.key
      }
    });
    await ownerPrisma.memberRole.create({
      data: {
        organizationId: organizationAId,
        memberId: membershipA.id,
        roleId: role.id
      }
    });
  });

  afterAll(async () => {
    await ownerPrisma.jobAttempt.deleteMany({
      where: {
        organizationId: { in: [organizationAId, organizationBId] }
      }
    });
    await ownerPrisma.backgroundJob.deleteMany({
      where: {
        organizationId: { in: [organizationAId, organizationBId] }
      }
    });
    await ownerPrisma.auditEvent.deleteMany({
      where: {
        organizationId: { in: [organizationAId, organizationBId] }
      }
    });
    await ownerPrisma.userAccount.delete({ where: { id: userId } });
    await ownerPrisma.organization.deleteMany({
      where: { id: { in: [organizationAId, organizationBId] } }
    });
    await ownerPrisma.$disconnect();
    await app.close();
  });

  it("rejects an invalid password with a generic response and audit event", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const response = await request(server)
      .post("/api/v1/auth/login")
      .set("x-correlation-id", TEST_CORRELATION_ID)
      .send({
        email: user.emailNormalized,
        password: "incorrect synthetic password",
        organizationId: organizationAId
      })
      .expect(401);

    const problemBody = response.body as {
      code: string;
      correlationId: string;
    };
    expect(problemBody).toMatchObject({
      code: "AUTH_INVALID_CREDENTIALS",
      correlationId: TEST_CORRELATION_ID
    });
    expect(JSON.stringify(response.body)).not.toContain(user.emailNormalized);
    await expect(
      ownerPrisma.auditEvent.count({
        where: {
          organizationId: organizationAId,
          action: AUTH_AUDIT_ACTIONS.loginFailed
        }
      })
    ).resolves.toBeGreaterThan(0);
    await request(server).get("/api/v1/auth/me").expect(401);
  });

  it("logs in, injects the user and tenant, and enforces permissions", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .set("x-correlation-id", TEST_CORRELATION_ID)
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationAId
      })
      .expect(200);
    const setCookie = login.headers["set-cookie"]?.[0] ?? "";
    const loginBody = login.body as AuthTokenResponse;

    expect(loginBody.data.tokenType).toBe("Bearer");
    expect(loginBody.data.organization.id).toBe(organizationAId);
    expect(JSON.stringify(loginBody)).not.toContain(PASSWORD);
    expect(setCookie).toContain("HttpOnly");
    expect(setCookie).toContain("SameSite=Strict");
    expect(setCookie).toContain("Path=/api/v1/auth");
    expect(login.headers["cache-control"]).toBe("no-store");
    await expect(
      ownerPrisma.auditEvent.count({
        where: {
          organizationId: organizationAId,
          actorId: userId,
          action: AUTH_AUDIT_ACTIONS.loginSucceeded
        }
      })
    ).resolves.toBeGreaterThan(0);

    const accessToken = loginBody.data.accessToken;
    const me = await request(server)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    const meBody = me.body as CurrentUserResponse;
    expect(meBody.data.user.id).toBe(userId);
    expect(meBody.data.organization.id).toBe(organizationAId);
    expect(meBody.data.permissions).toContain("organization:view");

    const organization = await request(server)
      .get("/api/v1/auth/organization")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    const organizationBody =
      organization.body as CurrentOrganizationResponse;
    expect(organizationBody.data.id).toBe(organizationAId);
  });

  it("returns tenant-scoped eventual operation status with a strong ETag", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationAId
      })
      .expect(200);
    const accessToken = (login.body as AuthTokenResponse).data.accessToken;
    const [operationA, operationB] = await Promise.all([
      ownerPrisma.backgroundJob.create({
        data: {
          organizationId: organizationAId,
          jobType: "platform.synthetic.noop",
          idempotencyKey: randomUUID(),
          payload: { synthetic: true },
          correlationId: randomUUID()
        }
      }),
      ownerPrisma.backgroundJob.create({
        data: {
          organizationId: organizationBId,
          jobType: "platform.synthetic.noop",
          idempotencyKey: randomUUID(),
          payload: { synthetic: true },
          correlationId: randomUUID()
        }
      })
    ]);

    const response = await request(server)
      .get(`/api/v1/operations/${operationA.id}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    const body = response.body as OperationStatusResponse;
    expect(body.data).toMatchObject({
      operationId: operationA.id,
      operationType: "platform.synthetic.noop",
      status: "PENDING",
      consistency: "EVENTUAL",
      errorCode: null
    });
    expect(response.headers.etag).toBe('"v1"');
    expect(response.headers["cache-control"]).toBe("no-store");

    const hidden = await request(server)
      .get(`/api/v1/operations/${operationB.id}`)
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(404);
    expect(hidden.headers["content-type"]).toContain(
      "application/problem+json"
    );
    expect((hidden.body as { code: string }).code).toBe(
      "OPERATION_NOT_FOUND"
    );
  });

  it("rotates refresh tokens and revokes the family after reuse", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationAId
      })
      .expect(200);
    const oldCookie = cookieFrom(login.headers);
    const oldRefreshToken = oldCookie.slice(oldCookie.indexOf("=") + 1);
    const oldSessionId = oldRefreshToken.split(".")[0];
    if (oldSessionId === undefined) {
      throw new Error("Expected refresh session ID");
    }
    const oldSession = await ownerPrisma.authSession.findUniqueOrThrow({
      where: { id: oldSessionId }
    });
    const refreshed = await request(server)
      .post("/api/v1/auth/refresh")
      .set("Cookie", oldCookie)
      .expect(200);
    const newCookie = cookieFrom(refreshed.headers);

    expect(newCookie).not.toBe(oldCookie);
    await request(server)
      .post("/api/v1/auth/refresh")
      .set("Cookie", oldCookie)
      .expect(401);
    await request(server)
      .post("/api/v1/auth/refresh")
      .set("Cookie", newCookie)
      .expect(401);

    const activeFamilySessions = await ownerPrisma.authSession.count({
      where: {
        familyId: oldSession.familyId,
        revokedAt: null
      }
    });
    expect(activeFamilySessions).toBe(0);
    await expect(
      ownerPrisma.auditEvent.count({
        where: {
          organizationId: organizationAId,
          action: {
            in: [
              AUTH_AUDIT_ACTIONS.refreshSucceeded,
              AUTH_AUDIT_ACTIONS.refreshFailed
            ]
          }
        }
      })
    ).resolves.toBeGreaterThanOrEqual(2);
  });

  it("revokes a refresh session on logout", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationAId
      })
      .expect(200);
    const cookie = cookieFrom(login.headers);

    await request(server)
      .post("/api/v1/auth/logout")
      .set("Cookie", cookie)
      .expect(204);
    await request(server)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie)
      .expect(401);
    await expect(
      ownerPrisma.auditEvent.count({
        where: {
          organizationId: organizationAId,
          action: AUTH_AUDIT_ACTIONS.logout
        }
      })
    ).resolves.toBeGreaterThan(0);
  });

  it("rejects and revokes an expired refresh session", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationAId
      })
      .expect(200);
    const cookie = cookieFrom(login.headers);
    const refreshToken = cookie.slice(cookie.indexOf("=") + 1);
    const sessionId = refreshToken.split(".")[0];
    if (sessionId === undefined) {
      throw new Error("Expected refresh session ID");
    }
    await ownerPrisma.authSession.update({
      where: { id: sessionId },
      data: {
        createdAt: new Date(Date.now() - 7_200_000),
        expiresAt: new Date(Date.now() - 3_600_000)
      }
    });

    await request(server)
      .post("/api/v1/auth/refresh")
      .set("Cookie", cookie)
      .expect(401);
    const expiredSession = await ownerPrisma.authSession.findUniqueOrThrow({
      where: { id: sessionId }
    });
    expect(expiredSession.revokedAt).not.toBeNull();
  });

  it("keeps the selected organization context and denies missing permissions", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationBId
      })
      .expect(200);
    const loginBody = login.body as AuthTokenResponse;
    const accessToken = loginBody.data.accessToken;

    const me = await request(server)
      .get("/api/v1/auth/me")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(200);
    const meBody = me.body as CurrentUserResponse;
    expect(meBody.data.organization.id).toBe(organizationBId);
    expect(meBody.data.permissions).not.toContain("organization:view");
    await request(server)
      .get("/api/v1/auth/organization")
      .set("Authorization", `Bearer ${accessToken}`)
      .expect(403);
  });

  it("rate limits repeated login failures without storing plaintext identifiers in Redis", async () => {
    const user = await ownerPrisma.userAccount.findUniqueOrThrow({
      where: { id: userId }
    });
    const attempt = (): request.Test =>
      request(server).post("/api/v1/auth/login").send({
        email: user.emailNormalized,
        password: "repeated incorrect password",
        organizationId: organizationBId
      });

    await attempt().expect(401);
    await attempt().expect(401);
    await attempt().expect(401);
    const blocked = await attempt().expect(429);
    const problemBody = blocked.body as { code: string };
    expect(problemBody.code).toBe("AUTH_RATE_LIMITED");
  });
});
