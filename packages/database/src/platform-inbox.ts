import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type PrismaClient
} from "@prisma/client";

import { canonicalJsonHash } from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

export class InboxPayloadConflictError extends Error {
  constructor() {
    super("Inbox event id was already consumed with a different payload");
    this.name = "InboxPayloadConflictError";
  }
}

export interface InboxMessageInput {
  tenant: TenantContext;
  consumerName: string;
  eventId: string;
  businessKey?: string;
  payload: Prisma.InputJsonValue;
}

async function replayDuplicate(
  prisma: PrismaClient,
  input: InboxMessageInput,
  payloadHash: string
): Promise<{ duplicate: boolean } | null> {
  return withTenantTransaction(prisma, input.tenant, async (transaction) => {
    const existing = await transaction.inboxMessage.findUnique({
      where: {
        organizationId_consumerName_eventId: {
          organizationId: input.tenant.organizationId,
          consumerName: input.consumerName,
          eventId: input.eventId
        }
      }
    });
    if (existing === null) {
      return null;
    }
    if (existing.payloadHash !== payloadHash) {
      throw new InboxPayloadConflictError();
    }
    return { duplicate: true };
  });
}

export async function consumeInboxMessage(
  prisma: PrismaClient,
  input: InboxMessageInput,
  handler: (
    transaction: Prisma.TransactionClient
  ) => Promise<void>
): Promise<{ duplicate: boolean }> {
  const payloadHash = canonicalJsonHash(input.payload);
  try {
    return await withTenantTransaction(
      prisma,
      input.tenant,
      async (transaction) => {
        const existing = await transaction.inboxMessage.findUnique({
          where: {
            organizationId_consumerName_eventId: {
              organizationId: input.tenant.organizationId,
              consumerName: input.consumerName,
              eventId: input.eventId
            }
          }
        });
        if (existing !== null) {
          if (existing.payloadHash !== payloadHash) {
            throw new InboxPayloadConflictError();
          }
          return { duplicate: true };
        }

        const message = await transaction.inboxMessage.create({
          data: {
            organizationId: input.tenant.organizationId,
            consumerName: input.consumerName,
            eventId: input.eventId,
            ...(input.businessKey === undefined
              ? {}
              : { businessKey: input.businessKey }),
            payloadHash,
            correlationId: input.tenant.correlationId
          }
        });
        await handler(transaction);
        await transaction.inboxMessage.update({
          where: { id: message.id },
          data: {
            status: "PROCESSED",
            processedAt: new Date()
          }
        });
        return { duplicate: false };
      },
      { isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted }
    );
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const replay = await replayDuplicate(prisma, input, payloadHash);
      if (replay !== null) {
        return replay;
      }
    }
    throw error;
  }
}
