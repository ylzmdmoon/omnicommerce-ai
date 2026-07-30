import type { Server } from "node:http";
import { randomUUID } from "node:crypto";

import type { INestApplication } from "@nestjs/common";
import type {
  AuthTokenResponse,
  ProductCoreCommandResponse
} from "@omnicommerce/contracts";
import { PrismaClient } from "@omnicommerce/database";
import { Test } from "@nestjs/testing";
import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { AppModule } from "../src/app.module.js";
import { PasswordService } from "../src/auth/password.service.js";
import { DependencyHealthService } from "../src/dependency-health.service.js";

const PASSWORD = "synthetic CW-004B HTTP password";
const OWNER_DATABASE_URL =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;

describe("CW-004B Product Core HTTP contract", () => {
  let app: INestApplication;
  let server: Server;
  let prisma: PrismaClient;
  let accessToken: string;
  let organizationAId: string;
  let organizationBId: string;
  let roleId: string;
  let partyId: string;
  let designRevisionId: string;
  const globalAttributeIds: string[] = [];

  const authorized = (): { Authorization: string } => ({
    Authorization: `Bearer ${accessToken}`
  });

  beforeAll(async () => {
    process.env.NODE_ENV = "test";
    process.env.MINIO_APP_ACCESS_KEY ??= "omnicommerce-app";
    process.env.MINIO_APP_SECRET_KEY ??= "local-app-development-only";
    process.env.AUTH_JWT_SECRET =
      "test-placeholder-secret-with-32-characters";
    process.env.AUTH_ACCESS_TOKEN_TTL_SECONDS = "60";
    process.env.AUTH_REFRESH_TOKEN_TTL_SECONDS = "3600";
    process.env.AUTH_LOGIN_MAX_FAILURES = "20";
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
    prisma =
      OWNER_DATABASE_URL === undefined
        ? new PrismaClient()
        : new PrismaClient({ datasourceUrl: OWNER_DATABASE_URL });
    const passwordHash = await app
      .get(PasswordService)
      .hashPassword(PASSWORD);
    const [organizationA, organizationB] = await Promise.all([
      prisma.organization.create({
        data: { name: `CW-004B HTTP tenant A ${randomUUID()}` }
      }),
      prisma.organization.create({
        data: { name: `CW-004B HTTP tenant B ${randomUUID()}` }
      })
    ]);
    organizationAId = organizationA.id;
    organizationBId = organizationB.id;
    const user = await prisma.userAccount.create({
      data: {
        emailNormalized: `cw004b-http-${randomUUID()}@example.invalid`,
        displayName: "CW-004B HTTP synthetic user",
        passwordHash
      }
    });
    const membership = await prisma.organizationMember.create({
      data: { organizationId: organizationAId, userId: user.id }
    });
    const role = await prisma.role.create({
      data: {
        organizationId: organizationAId,
        key: `cw004b-http-${randomUUID()}`,
        name: "CW-004B HTTP role"
      }
    });
    roleId = role.id;
    await prisma.memberRole.create({
      data: {
        organizationId: organizationAId,
        memberId: membership.id,
        roleId
      }
    });
    const login = await request(server)
      .post("/api/v1/auth/login")
      .send({
        email: user.emailNormalized,
        password: PASSWORD,
        organizationId: organizationAId
      })
      .expect(200);
    accessToken = (login.body as AuthTokenResponse).data.accessToken;
  });

  afterAll(async () => {
    await prisma.attributeDefinition.deleteMany({
      where: { id: { in: globalAttributeIds } }
    });
    await prisma.$disconnect();
    await app.close();
  });

  it("rejects unauthenticated and unauthorized Product Core writes", async () => {
    await request(server)
      .post("/api/v1/parties")
      .set("Idempotency-Key", randomUUID())
      .send({
        code: "HTTP.PARTY",
        type: "LEGAL_ENTITY",
        name: "Synthetic HTTP party"
      })
      .expect(401);
    await request(server)
      .post("/api/v1/parties")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: "HTTP.PARTY",
        type: "LEGAL_ENTITY",
        name: "Synthetic HTTP party"
      })
      .expect(403);
  });

  it("creates with permissions, rejects tenant override, and returns strong ETags", async () => {
    for (const permissionKey of [
      "party:view",
      "party:edit",
      "product:edit",
      "schema:view",
      "schema:edit"
    ]) {
      await prisma.rolePermission.create({
        data: {
          organizationId: organizationAId,
          roleId,
          permissionKey
        }
      });
    }
    await request(server)
      .post("/api/v1/parties")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: "HTTP.OVERRIDE",
        type: "LEGAL_ENTITY",
        name: "Forbidden override",
        organizationId: organizationBId
      })
      .expect(422);

    const partyPayload = {
      code: `HTTP.PARTY.${randomUUID().slice(0, 8).toUpperCase()}`,
      type: "LEGAL_ENTITY",
      name: "Synthetic HTTP party"
    } as const;
    const key = randomUUID();
    const created = await request(server)
      .post("/api/v1/parties")
      .set(authorized())
      .set("Idempotency-Key", key)
      .send(partyPayload)
      .expect(201);
    partyId = (created.body as ProductCoreCommandResponse).data.id;
    expect(created.headers.etag).toBe('"v1"');
    expect(created.headers["cache-control"]).toBe("no-store");
    const replay = await request(server)
      .post("/api/v1/parties")
      .set(authorized())
      .set("Idempotency-Key", key)
      .send(partyPayload)
      .expect(201);
    expect(replay.body).toEqual(created.body);
    await request(server)
      .post("/api/v1/parties")
      .set(authorized())
      .set("Idempotency-Key", key)
      .send({ ...partyPayload, name: "Different payload" })
      .expect(409);

    const family = await request(server)
      .post("/api/v1/product-families")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: `HTTP.FAMILY.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Synthetic HTTP family"
      })
      .expect(201);
    expect(family.headers.etag).toBe('"v1"');
    expect(family.headers["cache-control"]).toBe("no-store");
  });

  it("validates If-Match and releases a Product Design Revision once", async () => {
    const family = await request(server)
      .post("/api/v1/product-families")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        code: `HTTP.RELEASE.${randomUUID().slice(0, 8).toUpperCase()}`,
        name: "Release family"
      })
      .expect(201);
    const familyId = (family.body as ProductCoreCommandResponse).data.id;
    const design = await request(server)
      .post("/api/v1/product-designs")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({ familyId, code: `HTTP.DESIGN.${randomUUID().slice(0, 8).toUpperCase()}` })
      .expect(201);
    const designId = (design.body as ProductCoreCommandResponse).data.id;
    const revision = await request(server)
      .post("/api/v1/product-design-revisions")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        designId,
        revisionNo: 1,
        content: { summary: "Synthetic HTTP revision" }
      })
      .expect(201);
    designRevisionId =
      (revision.body as ProductCoreCommandResponse).data.id;
    await request(server)
      .post(`/api/v1/product-design-revisions/${designRevisionId}/release`)
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .expect(422);
    await request(server)
      .post(`/api/v1/product-design-revisions/${designRevisionId}/release`)
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", 'W/"v1"')
      .expect(422);
    const released = await request(server)
      .post(`/api/v1/product-design-revisions/${designRevisionId}/release`)
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .expect(200);
    expect(released.headers.etag).toBe('"v2"');
    await request(server)
      .post(`/api/v1/product-design-revisions/${designRevisionId}/release`)
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .set("If-Match", '"v1"')
      .expect(409)
      .expect(({ body }) => {
        expect((body as { code: string }).code).toBe(
          "CONCURRENCY_CONFLICT"
        );
      });
  });

  it("filters visible Attribute Definitions and maps cross-tenant references", async () => {
    const suffix = randomUUID().replaceAll("-", "");
    const global = await prisma.attributeDefinition.create({
      data: {
        scope: "GLOBAL",
        key: `core.synthetic.http_global_${suffix}`,
        name: "HTTP global attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    });
    globalAttributeIds.push(global.id);
    const current = await request(server)
      .post("/api/v1/attribute-definitions")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        key: `core.synthetic.http_tenant_${suffix}`,
        name: "HTTP tenant attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      })
      .expect(201);
    const other = await prisma.attributeDefinition.create({
      data: {
        scope: "TENANT",
        organizationId: organizationBId,
        key: `core.synthetic.http_other_${suffix}`,
        name: "Other tenant attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    });
    const visible = await request(server)
      .get("/api/v1/attribute-definitions")
      .set(authorized())
      .expect(200);
    const serialized = JSON.stringify(visible.body);
    expect(serialized).toContain(global.id);
    expect(serialized).toContain(
      (current.body as ProductCoreCommandResponse).data.id
    );
    expect(serialized).not.toContain(other.id);

    const partyB = await prisma.party.create({
      data: {
        organizationId: organizationBId,
        code: `HTTP.OTHER.${randomUUID().slice(0, 8).toUpperCase()}`,
        type: "LEGAL_ENTITY",
        name: "Other tenant party"
      }
    });
    const invalid = await request(server)
      .post("/api/v1/facilities")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        partyId: partyB.id,
        code: `HTTP.INVALID.${randomUUID().slice(0, 8).toUpperCase()}`,
        type: "FACTORY",
        name: "Invalid cross-tenant facility"
      })
      .expect(422);
    expect((invalid.body as { code: string }).code).toBe(
      "INVALID_REFERENCE"
    );
    expect(partyId).toBeDefined();
  });

  it("validates Requirement ASTs and freezes Requirements with their released Pack Version", async () => {
    const suffix = randomUUID().replaceAll("-", "");
    const pack = await prisma.schemaPack.create({
      data: {
        scope: "TENANT",
        organizationId: organizationAId,
        key: `core.synthetic.http_requirement_pack_${suffix}`,
        name: "HTTP requirement pack"
      }
    });
    const version = await prisma.schemaPackVersion.create({
      data: {
        scope: "TENANT",
        organizationId: organizationAId,
        schemaPackId: pack.id,
        versionNo: 1,
        schemaDocument: { type: "object" },
        contentHash:
          "0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef"
      }
    });
    const definition = await prisma.attributeDefinition.create({
      data: {
        scope: "TENANT",
        organizationId: organizationAId,
        key: `core.synthetic.http_requirement_${suffix}`,
        name: "HTTP requirement attribute",
        valueType: "TEXT",
        jsonSchema: { type: "string" }
      }
    });
    const basePayload = {
      schemaPackVersionId: version.id,
      attributeDefinitionId: definition.id,
      attributeScope: "TENANT",
      level: "CONDITIONAL_REQUIRED"
    } as const;
    let overDeepCondition: unknown = {
      op: "exists",
      attribute: "core.synthetic.value"
    };
    for (let depth = 0; depth < 10; depth += 1) {
      overDeepCondition = { op: "not", arg: overDeepCondition };
    }
    const beforeInvalid = await Promise.all([
      prisma.attributeRequirement.count({
        where: { organizationId: organizationAId }
      }),
      prisma.auditEvent.count({ where: { organizationId: organizationAId } }),
      prisma.entityRevision.count({
        where: { organizationId: organizationAId }
      }),
      prisma.outboxEvent.count({
        where: { organizationId: organizationAId }
      }),
      prisma.idempotencyRecord.count({
        where: { organizationId: organizationAId }
      })
    ]);
    await request(server)
      .post("/api/v1/attribute-requirements")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        ...basePayload,
        schemaPackVersionId: randomUUID(),
        condition: {
          op: "eq",
          attribute: "core.synthetic.value",
          value: 0
        }
      })
      .expect(422)
      .expect(({ body }) => {
        expect((body as { code: string }).code).toBe(
          "INVALID_REFERENCE"
        );
      });
    for (const condition of [
      { op: "eq", attribute: "core.synthetic.value" },
      {
        op: "exists",
        attribute: "core.synthetic.value",
        value: "forbidden"
      },
      { op: "in", attribute: "core.synthetic.value" },
      {
        op: "exists",
        attribute: "core.synthetic.value",
        script: "forbidden()"
      },
      overDeepCondition
    ]) {
      await request(server)
        .post("/api/v1/attribute-requirements")
        .set(authorized())
        .set("Idempotency-Key", randomUUID())
        .send({ ...basePayload, condition })
        .expect(422)
        .expect(({ body }) => {
          expect((body as { code: string }).code).toBe(
            "VALIDATION_FAILED"
          );
        });
    }
    const afterInvalid = await Promise.all([
      prisma.attributeRequirement.count({
        where: { organizationId: organizationAId }
      }),
      prisma.auditEvent.count({ where: { organizationId: organizationAId } }),
      prisma.entityRevision.count({
        where: { organizationId: organizationAId }
      }),
      prisma.outboxEvent.count({
        where: { organizationId: organizationAId }
      }),
      prisma.idempotencyRecord.count({
        where: { organizationId: organizationAId }
      })
    ]);
    expect(afterInvalid).toEqual(beforeInvalid);

    await request(server)
      .post("/api/v1/attribute-requirements")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        ...basePayload,
        condition: {
          op: "eq",
          attribute: "core.synthetic.value",
          value: 0
        },
        contextSignature: "valid-comparison"
      })
      .expect(201);

    await prisma.schemaPackVersion.update({
      where: { id: version.id },
      data: {
        status: "RELEASED",
        releasedAt: new Date(),
        rowVersion: { increment: 1 }
      }
    });
    const beforeReleasedCreate = await Promise.all([
      prisma.attributeRequirement.count({
        where: { organizationId: organizationAId }
      }),
      prisma.auditEvent.count({ where: { organizationId: organizationAId } }),
      prisma.entityRevision.count({
        where: { organizationId: organizationAId }
      }),
      prisma.outboxEvent.count({
        where: { organizationId: organizationAId }
      }),
      prisma.idempotencyRecord.count({
        where: { organizationId: organizationAId }
      })
    ]);
    await request(server)
      .post("/api/v1/attribute-requirements")
      .set(authorized())
      .set("Idempotency-Key", randomUUID())
      .send({
        ...basePayload,
        condition: {
          op: "eq",
          attribute: "core.synthetic.value",
          value: 1
        },
        contextSignature: "forbidden-after-release"
      })
      .expect(409)
      .expect(({ body }) => {
        expect((body as { code: string }).code).toBe(
          "RESOURCE_STATE_CONFLICT"
        );
      });
    const afterReleasedCreate = await Promise.all([
      prisma.attributeRequirement.count({
        where: { organizationId: organizationAId }
      }),
      prisma.auditEvent.count({ where: { organizationId: organizationAId } }),
      prisma.entityRevision.count({
        where: { organizationId: organizationAId }
      }),
      prisma.outboxEvent.count({
        where: { organizationId: organizationAId }
      }),
      prisma.idempotencyRecord.count({
        where: { organizationId: organizationAId }
      })
    ]);
    expect(afterReleasedCreate).toEqual(beforeReleasedCreate);
  });

  it("rejects invalid External Identifier input before kernel writes", async () => {
    const before = await Promise.all([
      prisma.externalIdentifier.count({
        where: { organizationId: organizationAId }
      }),
      prisma.auditEvent.count({ where: { organizationId: organizationAId } }),
      prisma.entityRevision.count({
        where: { organizationId: organizationAId }
      }),
      prisma.outboxEvent.count({
        where: { organizationId: organizationAId }
      }),
      prisma.idempotencyRecord.count({
        where: { organizationId: organizationAId }
      })
    ]);
    for (const payload of [
      {
        namespace: "invalid namespace!",
        value: "synthetic"
      },
      {
        namespace: "gtin",
        value: "   "
      }
    ]) {
      await request(server)
        .post("/api/v1/external-identifiers")
        .set(authorized())
        .set("Idempotency-Key", randomUUID())
        .send({
          ...payload,
          subjectType: "TRADE_ITEM",
          subjectId: randomUUID()
        })
        .expect(422)
        .expect(({ body }) => {
          expect((body as { code: string }).code).toBe(
            "VALIDATION_FAILED"
          );
        });
    }
    const after = await Promise.all([
      prisma.externalIdentifier.count({
        where: { organizationId: organizationAId }
      }),
      prisma.auditEvent.count({ where: { organizationId: organizationAId } }),
      prisma.entityRevision.count({
        where: { organizationId: organizationAId }
      }),
      prisma.outboxEvent.count({
        where: { organizationId: organizationAId }
      }),
      prisma.idempotencyRecord.count({
        where: { organizationId: organizationAId }
      })
    ]);
    expect(after).toEqual(before);
  });
});
