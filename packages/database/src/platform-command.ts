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

type CommandRecord<T, TRecord> =
  | TRecord
  | TRecord[]
  | ((response: T) => TRecord | TRecord[]);

export interface IdempotentKernelCommand<T extends Prisma.InputJsonValue> {
  tenant: TenantContext;
  scope: string;
  idempotencyKey: string;
  request: unknown;
  responseStatus: number;
  audit: CommandRecord<T, AuditInput>;
  revision?: CommandRecord<T, RevisionInput>;
  event: CommandRecord<T, EventInput>;
  causationId?: string | null;
  execute: (
    transaction: Prisma.TransactionClient
  ) => Promise<T>;
}

function commandRecords<T, TRecord>(
  record: CommandRecord<T, TRecord>,
  response: T
): TRecord[] {
  const resolved = typeof record === "function"
    ? (record as (value: T) => TRecord | TRecord[])(response)
    : record;
  return Array.isArray(resolved) ? resolved : [resolved];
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
        for (const audit of commandRecords(command.audit, response)) {
          await transaction.auditEvent.create({
            data: {
              organizationId: command.tenant.organizationId,
              actorId: command.tenant.actorId,
              action: audit.action,
              resourceType: audit.resourceType,
              resourceId: audit.resourceId,
              correlationId: command.tenant.correlationId,
              ...(audit.summary === undefined
                ? {}
                : { summary: audit.summary })
            }
          });
        }
        if (command.revision !== undefined) {
          for (const revision of commandRecords(command.revision, response)) {
            await transaction.entityRevision.create({
              data: {
                organizationId: command.tenant.organizationId,
                entityType: revision.entityType,
                entityId: revision.entityId,
                entityVersion: revision.entityVersion,
                payloadHash: revision.payloadHash,
                actorId: command.tenant.actorId,
                correlationId: command.tenant.correlationId,
                ...(command.causationId === undefined
                  ? {}
                  : { causationId: command.causationId }),
                ...(revision.changeSummary === undefined
                  ? {}
                  : { changeSummary: revision.changeSummary })
              }
            });
          }
        }
        for (const event of commandRecords(command.event, response)) {
          await transaction.outboxEvent.create({
            data: {
              id: event.id ?? randomUUID(),
              organizationId: command.tenant.organizationId,
              source: event.source,
              eventType: event.type,
              eventVersion: event.eventVersion ?? 1,
              subject: event.subject,
              aggregateType: event.aggregateType,
              aggregateId: event.aggregateId,
              aggregateVersion: event.aggregateVersion,
              payload: event.payload,
              classification: event.classification,
              correlationId: command.tenant.correlationId,
              ...(command.causationId === undefined
                ? {}
                : { causationId: command.causationId })
            }
          });
        }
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
