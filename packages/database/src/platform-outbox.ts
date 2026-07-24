import type {
  IntegrationEventEnvelope,
  TenantContext
} from "@omnicommerce/contracts";
import type {
  OutboxEvent,
  PrismaClient
} from "@prisma/client";

import { retryDelaySeconds } from "./platform-jobs.js";
import { withTenantTransaction } from "./tenant-transaction.js";

export interface ClaimedOutboxEvent {
  eventId: string;
  organizationId: string;
}

export type OutboxPublisher = (
  event: IntegrationEventEnvelope
) => Promise<void>;

export function toIntegrationEventEnvelope(
  event: OutboxEvent
): IntegrationEventEnvelope {
  return {
    specversion: "1.0",
    id: event.id,
    source: event.source,
    type: event.eventType,
    subject: event.subject,
    time: event.occurredAt.toISOString(),
    tenantid: event.organizationId,
    eventversion: event.eventVersion,
    aggregateversion: event.aggregateVersion,
    correlationid: event.correlationId,
    causationid: event.causationId,
    classification: event.classification,
    data: event.payload
  };
}

export async function claimOutboxEvents(
  prisma: PrismaClient,
  workerId: string,
  batchSize = 50,
  leaseSeconds = 30
): Promise<ClaimedOutboxEvent[]> {
  return prisma.$queryRaw<ClaimedOutboxEvent[]>`
    SELECT
      event_id AS "eventId",
      organization_id AS "organizationId"
    FROM platform_claim_outbox_events(
      ${workerId},
      CAST(${batchSize} AS INTEGER),
      CAST(${leaseSeconds} AS INTEGER)
    )
  `;
}

function tenantForClaim(
  claim: ClaimedOutboxEvent,
  correlationId: string
): TenantContext {
  return {
    organizationId: claim.organizationId,
    actorId: null,
    correlationId
  };
}

export async function dispatchOutboxBatch(
  prisma: PrismaClient,
  workerId: string,
  publisher: OutboxPublisher,
  options: {
    batchSize?: number;
    leaseSeconds?: number;
    maxAttempts?: number;
    baseRetrySeconds?: number;
    maximumRetrySeconds?: number;
  } = {}
): Promise<{ dispatched: number; failed: number }> {
  const claims = await claimOutboxEvents(
    prisma,
    workerId,
    options.batchSize ?? 50,
    options.leaseSeconds ?? 30
  );
  let dispatched = 0;
  let failed = 0;

  for (const claim of claims) {
    const event = await withTenantTransaction(
      prisma,
      tenantForClaim(claim, claim.eventId),
      (transaction) =>
        transaction.outboxEvent.findFirstOrThrow({
          where: {
            id: claim.eventId,
            organizationId: claim.organizationId,
            status: "LEASED",
            leaseOwner: workerId
          }
        })
    );

    try {
      // Publishing is intentionally outside the database transaction.
      await publisher(toIntegrationEventEnvelope(event));
      await withTenantTransaction(
        prisma,
        tenantForClaim(claim, event.correlationId),
        async (transaction) => {
          const published = await transaction.outboxEvent.updateMany({
            where: {
              id: event.id,
              organizationId: claim.organizationId,
              status: "LEASED",
              leaseOwner: workerId
            },
            data: {
              status: "PUBLISHED",
              publishedAt: new Date(),
              leaseOwner: null,
              leaseUntil: null,
              lastError: null
            }
          });
          if (published.count !== 1) {
            throw new Error("Outbox event lease was lost");
          }
        }
      );
      dispatched += 1;
    } catch (error) {
      const maxAttempts = options.maxAttempts ?? 5;
      const deadLetter = event.attemptCount >= maxAttempts;
      await withTenantTransaction(
        prisma,
        tenantForClaim(claim, event.correlationId),
        async (transaction) => {
          await transaction.outboxEvent.updateMany({
            where: {
              id: event.id,
              organizationId: claim.organizationId,
              status: "LEASED",
              leaseOwner: workerId
            },
            data: {
              status: deadLetter ? "DEAD_LETTER" : "RETRY_WAIT",
              availableAt: deadLetter
                ? event.availableAt
                : new Date(
                    Date.now() +
                      retryDelaySeconds(
                        event.attemptCount,
                        options.baseRetrySeconds ?? 5,
                        options.maximumRetrySeconds ?? 300
                      ) *
                        1000
                  ),
              leaseOwner: null,
              leaseUntil: null,
              lastError:
                error instanceof Error
                  ? error.message.slice(0, 1024)
                  : "Unknown dispatcher error"
            }
          });
        }
      );
      failed += 1;
    }
  }
  return { dispatched, failed };
}
