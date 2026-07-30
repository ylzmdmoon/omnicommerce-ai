import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type PrismaClient
} from "@prisma/client";

import {
  canonicalJsonHash,
  IdempotencyConflictError,
  IdempotencyInProgressError
} from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const IDEMPOTENCY_RETENTION_MS = 24 * 60 * 60 * 1000;

interface AuditInput {
  action: string;
  resourceType: string;
  resourceId: string | null;
  summary?: Prisma.InputJsonValue;
}

interface RevisionInput {
  entityType: string;
  entityId: string;
  entityVersion: number;
  payloadHash: string;
  changeSummary?: Prisma.InputJsonValue;
}

interface EventInput {
  id?: string;
  source: string;
  type: string;
  subject: string;
  eventVersion?: number;
  aggregateType: string;
  aggregateId: string;
  aggregateVersion: number;
  classification: string;
  payload: Prisma.InputJsonValue;
}

export interface IdempotentKernelCommand<T extends Prisma.InputJsonValue> {
  tenant: TenantContext;
  scope: string;
  idempotencyKey: string;
  request: unknown;
  responseStatus: number;
  audit: AuditInput;
  revision: RevisionInput;
  event: EventInput;
  causationId?: string | null;
  execute: (
    transaction: Prisma.TransactionClient
  ) => Promise<T>;
}

function isUniqueConstraint(error: unknown): boolean {
  return (
    error instanceof Prisma.PrismaClientKnownRequestError &&
    error.code === "P2002"
  );
}

async function replay<T extends Prisma.InputJsonValue>(
  prisma: PrismaClient,
  command: IdempotentKernelCommand<T>,
  requestHash: string,
  originalError: unknown
): Promise<T> {
  return withTenantTransaction(prisma, command.tenant, async (transaction) => {
    const record = await transaction.idempotencyRecord.findUnique({
      where: {
        organizationId_scope_key: {
          organizationId: command.tenant.organizationId,
          scope: command.scope,
          key: command.idempotencyKey
        }
      }
    });
    if (record === null) {
      throw originalError;
    }
    if (record.requestHash !== requestHash) {
      throw new IdempotencyConflictError();
    }
    if (
      record.status !== "COMPLETED" ||
      record.responsePayload === null
    ) {
      throw new IdempotencyInProgressError();
    }
    return record.responsePayload as unknown as T;
  });
}

export async function findIdempotentKernelResult<
  T extends Prisma.InputJsonValue
>(
  prisma: PrismaClient,
  tenant: TenantContext,
  scope: string,
  idempotencyKey: string,
  request: unknown
): Promise<T | null> {
  const requestHash = canonicalJsonHash(request);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const record = await transaction.idempotencyRecord.findUnique({
      where: {
        organizationId_scope_key: {
          organizationId: tenant.organizationId,
          scope,
          key: idempotencyKey
        }
      }
    });
    if (record === null) {
      return null;
    }
    if (record.requestHash !== requestHash) {
      throw new IdempotencyConflictError();
    }
    if (record.status !== "COMPLETED" || record.responsePayload === null) {
      throw new IdempotencyInProgressError();
    }
    return record.responsePayload as unknown as T;
  });
}

export async function executeIdempotentKernelCommand<
  T extends Prisma.InputJsonValue
>(
  prisma: PrismaClient,
  command: IdempotentKernelCommand<T>
): Promise<T> {
  const requestHash = canonicalJsonHash(command.request);
  try {
    return await withTenantTransaction(
      prisma,
      command.tenant,
      async (transaction) => {
        const existing = await transaction.idempotencyRecord.findUnique({
          where: {
            organizationId_scope_key: {
              organizationId: command.tenant.organizationId,
              scope: command.scope,
              key: command.idempotencyKey
            }
          }
        });
        if (existing !== null) {
          if (existing.requestHash !== requestHash) {
            throw new IdempotencyConflictError();
          }
          if (
            existing.status !== "COMPLETED" ||
            existing.responsePayload === null
          ) {
            throw new IdempotencyInProgressError();
          }
          return existing.responsePayload as unknown as T;
        }

        const record = await transaction.idempotencyRecord.create({
          data: {
            organizationId: command.tenant.organizationId,
            scope: command.scope,
            key: command.idempotencyKey,
            requestHash,
            expiresAt: new Date(Date.now() + IDEMPOTENCY_RETENTION_MS)
          }
        });
        const response = await command.execute(transaction);

        await transaction.auditEvent.create({
          data: {
            organizationId: command.tenant.organizationId,
            actorId: command.tenant.actorId,
            action: command.audit.action,
            resourceType: command.audit.resourceType,
            resourceId: command.audit.resourceId,
            correlationId: command.tenant.correlationId,
            ...(command.audit.summary === undefined
              ? {}
              : { summary: command.audit.summary })
          }
        });
        await transaction.entityRevision.create({
          data: {
            organizationId: command.tenant.organizationId,
            entityType: command.revision.entityType,
            entityId: command.revision.entityId,
            entityVersion: command.revision.entityVersion,
            payloadHash: command.revision.payloadHash,
            actorId: command.tenant.actorId,
            correlationId: command.tenant.correlationId,
            ...(command.causationId === undefined
              ? {}
              : { causationId: command.causationId }),
            ...(command.revision.changeSummary === undefined
              ? {}
              : { changeSummary: command.revision.changeSummary })
          }
        });
        await transaction.outboxEvent.create({
          data: {
            id: command.event.id ?? randomUUID(),
            organizationId: command.tenant.organizationId,
            source: command.event.source,
            eventType: command.event.type,
            eventVersion: command.event.eventVersion ?? 1,
            subject: command.event.subject,
            aggregateType: command.event.aggregateType,
            aggregateId: command.event.aggregateId,
            aggregateVersion: command.event.aggregateVersion,
            payload: command.event.payload,
            classification: command.event.classification,
            correlationId: command.tenant.correlationId,
            ...(command.causationId === undefined
              ? {}
              : { causationId: command.causationId })
          }
        });
        await transaction.idempotencyRecord.update({
          where: { id: record.id },
          data: {
            status: "COMPLETED",
            responseStatus: command.responseStatus,
            responsePayload: response,
            rowVersion: { increment: 1 }
          }
        });
        return response;
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }
    );
  } catch (error) {
    if (!isUniqueConstraint(error)) {
      throw error;
    }
    return replay(prisma, command, requestHash, error);
  }
}
