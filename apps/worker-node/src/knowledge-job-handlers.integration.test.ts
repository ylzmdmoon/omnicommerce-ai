import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  type BackgroundJob,
  PrismaClient
} from "@omnicommerce/database";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

import { KnowledgeJobHandlers } from "./knowledge-job-handlers.js";

const ownerUrl = process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerUrl });

function tenant(organizationId: string): TenantContext {
  return { organizationId, actorId: null, correlationId: randomUUID() };
}

beforeAll(async () => prisma.$connect());
afterAll(async () => prisma.$disconnect());

describe("CW-004D Evidence expiry worker", () => {
  it("expires once and replays without duplicate events", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004D expiry ${randomUUID()}` }
    });
    const evidence = await prisma.evidence.create({
      data: {
        organizationId: organization.id,
        code: `EXPIRY.${randomUUID().slice(0, 8)}`,
        evidenceType: "TEST_REPORT",
        updatedAt: new Date()
      }
    });
    const revision = await prisma.evidenceRevision.create({
      data: {
        organizationId: organization.id,
        evidenceId: evidence.id,
        revisionNo: 1,
        scope: "GENERAL",
        status: "VERIFIED",
        validUntil: new Date(Date.now() - 1000),
        verifiedAt: new Date(Date.now() - 2000),
        updatedAt: new Date()
      }
    });
    await prisma.evidence.update({
      where: { id: evidence.id },
      data: { currentRevisionId: revision.id }
    });
    const job = {
      id: randomUUID(),
      jobType: "knowledge.evidence.expire",
      payload: { evidenceRevisionId: revision.id },
      correlationId: randomUUID()
    } as unknown as BackgroundJob;
    const handler = new KnowledgeJobHandlers(prisma);
    await handler.execute(job, tenant(organization.id));
    const beforeReplay = await prisma.outboxEvent.count({
      where: {
        organizationId: organization.id,
        aggregateId: revision.id,
        eventType: "knowledge.evidence.expired.v1"
      }
    });
    await handler.execute(job, tenant(organization.id));
    expect(
      await prisma.evidenceRevision.findUniqueOrThrow({
        where: { id: revision.id }
      })
    ).toMatchObject({ status: "EXPIRED", rowVersion: 2 });
    expect(beforeReplay).toBe(1);
    expect(
      await prisma.outboxEvent.count({
        where: {
          organizationId: organization.id,
          aggregateId: revision.id,
          eventType: "knowledge.evidence.expired.v1"
        }
      })
    ).toBe(1);
  });

  it("acknowledges a superseded expiry job without retrying or producing side effects", async () => {
    const organization = await prisma.organization.create({
      data: { name: `CW-004D superseded expiry ${randomUUID()}` }
    });
    const evidence = await prisma.evidence.create({
      data: {
        organizationId: organization.id,
        code: `SUPERSEDED.${randomUUID().slice(0, 8)}`,
        evidenceType: "TEST_REPORT",
        updatedAt: new Date()
      }
    });
    const superseded = await prisma.evidenceRevision.create({
      data: {
        organizationId: organization.id,
        evidenceId: evidence.id,
        revisionNo: 1,
        scope: "GENERAL",
        status: "SUPERSEDED",
        submittedAt: new Date(Date.now() - 3000),
        verifiedAt: new Date(Date.now() - 2000),
        rowVersion: 4,
        updatedAt: new Date()
      }
    });
    const current = await prisma.evidenceRevision.create({
      data: {
        organizationId: organization.id,
        evidenceId: evidence.id,
        revisionNo: 2,
        scope: "GENERAL",
        status: "VERIFIED",
        submittedAt: new Date(Date.now() - 2000),
        verifiedAt: new Date(Date.now() - 1000),
        rowVersion: 3,
        updatedAt: new Date()
      }
    });
    await prisma.evidence.update({
      where: { id: evidence.id },
      data: { currentRevisionId: current.id, rowVersion: 3 }
    });
    const job = {
      id: randomUUID(),
      jobType: "knowledge.evidence.expire",
      payload: { evidenceRevisionId: superseded.id },
      correlationId: randomUUID()
    } as unknown as BackgroundJob;
    const handler = new KnowledgeJobHandlers(prisma);
    const counts = async (): Promise<
      [number, number, number, number, number, number]
    > =>
      Promise.all([
        prisma.auditEvent.count({ where: { organizationId: organization.id } }),
        prisma.entityRevision.count({ where: { organizationId: organization.id } }),
        prisma.outboxEvent.count({ where: { organizationId: organization.id } }),
        prisma.dataQualityIssue.count({ where: { organizationId: organization.id } }),
        prisma.reviewTask.count({ where: { organizationId: organization.id } }),
        prisma.idempotencyRecord.count({ where: { organizationId: organization.id } })
      ]);

    const before = await counts();
    await expect(
      handler.execute(job, tenant(organization.id))
    ).resolves.toBeUndefined();
    await expect(
      handler.execute(job, tenant(organization.id))
    ).resolves.toBeUndefined();
    const after = await counts();
    expect(after.slice(0, 5)).toEqual(before.slice(0, 5));
    expect(after[5]).toBe(before[5] + 1);
    expect(
      await prisma.evidenceRevision.findUniqueOrThrow({
        where: { id: superseded.id }
      })
    ).toMatchObject({ status: "SUPERSEDED", rowVersion: 4 });
  });
});
