import { randomUUID } from "node:crypto";

import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import { executeIdempotentKernelCommand } from "./platform-command.js";

describe("platform command multiple governance records", () => {
  it("writes multiple Audits, Revisions, and Outbox events in one command", async () => {
    const organizationId = randomUUID();
    const writes = { audits: 0, revisions: 0, events: 0 };
    const transaction = {
      $executeRawUnsafe: vi.fn().mockResolvedValue(0),
      $queryRaw: vi.fn().mockResolvedValue([]),
      idempotencyRecord: {
        findUnique: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({ id: randomUUID() }),
        update: vi.fn().mockResolvedValue({})
      },
      auditEvent: {
        create: vi.fn().mockImplementation(() => {
          writes.audits += 1;
          return Promise.resolve({});
        })
      },
      entityRevision: {
        create: vi.fn().mockImplementation(() => {
          writes.revisions += 1;
          return Promise.resolve({});
        })
      },
      outboxEvent: {
        create: vi.fn().mockImplementation(() => {
          writes.events += 1;
          return Promise.resolve({});
        })
      }
    };
    const prisma = {
      $transaction: vi.fn().mockImplementation(
        (work: (value: typeof transaction) => Promise<unknown>) =>
          work(transaction)
      )
    } as unknown as PrismaClient;
    const aggregateId = randomUUID();

    await executeIdempotentKernelCommand(prisma, {
      tenant: {
        organizationId,
        actorId: null,
        correlationId: randomUUID()
      },
      scope: "platform.multiple-records.test",
      idempotencyKey: randomUUID(),
      request: { aggregateId },
      responseStatus: 200,
      audit: [
        { action: "FIRST", resourceType: "TEST", resourceId: aggregateId },
        { action: "SECOND", resourceType: "TEST", resourceId: aggregateId }
      ],
      revision: [
        {
          entityType: "TEST",
          entityId: aggregateId,
          entityVersion: 1,
          payloadHash: "a".repeat(64)
        },
        {
          entityType: "TEST_CHILD",
          entityId: randomUUID(),
          entityVersion: 1,
          payloadHash: "b".repeat(64)
        }
      ],
      event: [
        {
          source: "/test",
          type: "test.first.v1",
          subject: `test/${aggregateId}`,
          aggregateType: "TEST",
          aggregateId,
          aggregateVersion: 1,
          classification: "INTERNAL",
          payload: { id: aggregateId }
        },
        {
          source: "/test",
          type: "test.second.v1",
          subject: `test/${aggregateId}`,
          aggregateType: "TEST",
          aggregateId,
          aggregateVersion: 1,
          classification: "INTERNAL",
          payload: { id: aggregateId }
        }
      ],
      execute: () => Promise.resolve({ id: aggregateId })
    });

    expect(writes).toEqual({ audits: 2, revisions: 2, events: 2 });
  });
});
