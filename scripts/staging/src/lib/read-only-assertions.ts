import { Prisma, PrismaClient } from "@prisma/client";

const FORBIDDEN_SAFE_EVENT_FIELDS = new Set([
  "authorization",
  "body",
  "credential",
  "credentialRef",
  "headers",
  "leaseOwner",
  "leaseToken",
  "password",
  "rawRequest",
  "rawResponse",
  "secret",
  "summary"
]);

export interface SafeDatabaseAssertionResult {
  ticketId: string;
  ticketStatus: string;
  ticketVersion: number;
  attemptCount: 0 | 1;
  attemptStatus: string | null;
  attemptVersion: number | null;
  ticketRevisionPresent: true;
  attemptRevisionPresent: boolean;
  attemptAuditCount: number;
  attemptOutboxCount: number;
}

export interface SafeGovernanceAssertionResult {
  caseId: string;
  caseStatus: string;
  caseRevisionPresent: true;
  caseEvidenceRevisionCount: number;
  authorizationId: string;
  authorizationStatus: string;
  authorizationRevisionPresent: true;
  retryEvidenceRevisionCount: number;
  lineageId: string;
  lineageReleaseState: string;
  lineageVersion: number;
  lineageRevisionPresent: true;
  auditCount: number;
  outboxCount: number;
}

function assertSafeObject(value: unknown, path = "payload"): void {
  if (value === null || typeof value !== "object") return;
  if (Array.isArray(value)) {
    value.forEach((item, index) => assertSafeObject(item, `${path}[${index}]`));
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SAFE_EVENT_FIELDS.has(key)) throw new Error(`Unsafe field detected in ${path}: ${key}`);
    assertSafeObject(nested, `${path}.${key}`);
  }
}

export async function assertConnectedDatabase(
  prisma: PrismaClient,
  expectedDatabaseName: string
): Promise<void> {
  const rows = await prisma.$queryRaw<Array<{ databaseName: string }>>(
    Prisma.sql`SELECT current_database() AS "databaseName"`
  );
  if (rows[0]?.databaseName !== expectedDatabaseName) throw new Error("Read-only assertion database identity does not match exactly.");
}

export async function assertExecutionEvidence(
  prisma: PrismaClient,
  organizationId: string,
  ticketId: string
): Promise<SafeDatabaseAssertionResult> {
  const ticket = await prisma.commerceExecutionTicket.findFirst({ where: { organizationId, id: ticketId } });
  if (ticket === null) throw new Error(`Ticket ${ticketId} is missing from the asserted staging tenant.`);
  const attempts = await prisma.commerceExecutionAttempt.findMany({ where: { organizationId, ticketId }, orderBy: { id: "asc" } });
  if (attempts.length > 1) throw new Error(`Ticket ${ticketId} violates the permanent one-Attempt invariant.`);
  const attempt = attempts[0] ?? null;
  const ticketRevision = await prisma.entityRevision.findUnique({
    where: { organizationId_entityType_entityId_entityVersion: { organizationId, entityType: "COMMERCE_EXECUTION_TICKET", entityId: ticket.id, entityVersion: ticket.rowVersion } }
  });
  if (ticketRevision === null) throw new Error(`Ticket ${ticketId} current business Revision is missing.`);
  let attemptRevisionPresent = false;
  let attemptAuditCount = 0;
  let attemptOutboxCount = 0;
  if (attempt !== null) {
    const revision = await prisma.entityRevision.findUnique({
      where: { organizationId_entityType_entityId_entityVersion: { organizationId, entityType: "COMMERCE_EXECUTION_ATTEMPT", entityId: attempt.id, entityVersion: attempt.rowVersion } }
    });
    attemptRevisionPresent = revision !== null;
    if (!attemptRevisionPresent) throw new Error(`Attempt for ${ticketId} current business Revision is missing.`);
    const [audits, events] = await Promise.all([
      prisma.auditEvent.findMany({ where: { organizationId, resourceType: "COMMERCE_EXECUTION_ATTEMPT", resourceId: attempt.id }, select: { summary: true } }),
      prisma.outboxEvent.findMany({ where: { organizationId, aggregateType: "COMMERCE_EXECUTION_ATTEMPT", aggregateId: attempt.id }, select: { payload: true } })
    ]);
    if (audits.length === 0 || events.length === 0) throw new Error(`Attempt for ${ticketId} is missing Audit or Outbox evidence.`);
    audits.forEach(({ summary }) => assertSafeObject(summary, "audit.summary"));
    events.forEach(({ payload }) => assertSafeObject(payload, "outbox.payload"));
    attemptAuditCount = audits.length;
    attemptOutboxCount = events.length;
  }
  return {
    ticketId,
    ticketStatus: ticket.status,
    ticketVersion: ticket.rowVersion,
    attemptCount: attempts.length as 0 | 1,
    attemptStatus: attempt?.status ?? null,
    attemptVersion: attempt?.rowVersion ?? null,
    ticketRevisionPresent: true,
    attemptRevisionPresent,
    attemptAuditCount,
    attemptOutboxCount
  };
}

export async function assertGovernanceEvidence(
  prisma: PrismaClient,
  organizationId: string,
  input: { caseId: string; authorizationId: string; lineageId: string }
): Promise<SafeGovernanceAssertionResult> {
  const [reconciliationCase, authorization, lineage] = await Promise.all([
    prisma.commerceExecutionReconciliationCase.findFirst({ where: { organizationId, id: input.caseId } }),
    prisma.commerceExecutionRetryAuthorization.findFirst({ where: { organizationId, id: input.authorizationId } }),
    prisma.commerceExecutionTicketLineage.findFirst({ where: { organizationId, id: input.lineageId } })
  ]);
  if (reconciliationCase === null || authorization === null || lineage === null) throw new Error("Governance assertion resource is missing from the staging tenant.");
  const [caseRevision, authorizationRevision, lineageRevision, reconciliationEvidence, retryEvidence] = await Promise.all([
    prisma.entityRevision.findUnique({ where: { organizationId_entityType_entityId_entityVersion: { organizationId, entityType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", entityId: reconciliationCase.id, entityVersion: reconciliationCase.rowVersion } } }),
    prisma.entityRevision.findUnique({ where: { organizationId_entityType_entityId_entityVersion: { organizationId, entityType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", entityId: authorization.id, entityVersion: authorization.rowVersion } } }),
    prisma.entityRevision.findUnique({ where: { organizationId_entityType_entityId_entityVersion: { organizationId, entityType: "COMMERCE_EXECUTION_TICKET_LINEAGE", entityId: lineage.id, entityVersion: lineage.rowVersion } } }),
    prisma.commerceExecutionReconciliationEvidence.findMany({ where: { organizationId, caseId: reconciliationCase.id }, select: { id: true } }),
    prisma.commerceExecutionRetryEvidence.findMany({ where: { organizationId, retryAuthorizationId: authorization.id }, select: { id: true } })
  ]);
  if (caseRevision === null || authorizationRevision === null || lineageRevision === null) throw new Error("Governance current business Revision is missing.");
  const [caseEvidenceRevisions, retryEvidenceRevisions, audits, events] = await Promise.all([
    prisma.entityRevision.findMany({ where: { organizationId, entityType: "COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE", entityId: { in: reconciliationEvidence.map(({ id }) => id) }, entityVersion: 1 } }),
    prisma.entityRevision.findMany({ where: { organizationId, entityType: "COMMERCE_EXECUTION_RETRY_EVIDENCE", entityId: { in: retryEvidence.map(({ id }) => id) }, entityVersion: 1 } }),
    prisma.auditEvent.findMany({ where: { organizationId, OR: [
      { resourceType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", resourceId: reconciliationCase.id },
      { resourceType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", resourceId: authorization.id },
      { resourceType: "COMMERCE_EXECUTION_TICKET_LINEAGE", resourceId: lineage.id },
      { resourceType: "COMMERCE_EXECUTION_RECONCILIATION_EVIDENCE", resourceId: { in: reconciliationEvidence.map(({ id }) => id) } },
      { resourceType: "COMMERCE_EXECUTION_RETRY_EVIDENCE", resourceId: { in: retryEvidence.map(({ id }) => id) } }
    ] }, select: { summary: true } }),
    prisma.outboxEvent.findMany({ where: { organizationId, OR: [
      { aggregateType: "COMMERCE_EXECUTION_RECONCILIATION_CASE", aggregateId: reconciliationCase.id },
      { aggregateType: "COMMERCE_EXECUTION_RETRY_AUTHORIZATION", aggregateId: authorization.id },
      { aggregateType: "COMMERCE_EXECUTION_TICKET_LINEAGE", aggregateId: lineage.id }
    ] }, select: { payload: true } })
  ]);
  if (caseEvidenceRevisions.length !== reconciliationEvidence.length || retryEvidenceRevisions.length !== retryEvidence.length) {
    throw new Error("Governance Evidence version-1 Revision cardinality is incomplete.");
  }
  if (audits.length === 0 || events.length === 0) throw new Error("Governance Audit/Outbox evidence is missing.");
  audits.forEach(({ summary }) => assertSafeObject(summary, "audit.summary"));
  events.forEach(({ payload }) => assertSafeObject(payload, "outbox.payload"));
  return {
    caseId: reconciliationCase.id,
    caseStatus: reconciliationCase.status,
    caseRevisionPresent: true,
    caseEvidenceRevisionCount: caseEvidenceRevisions.length,
    authorizationId: authorization.id,
    authorizationStatus: authorization.status,
    authorizationRevisionPresent: true,
    retryEvidenceRevisionCount: retryEvidenceRevisions.length,
    lineageId: lineage.id,
    lineageReleaseState: lineage.releaseState,
    lineageVersion: lineage.rowVersion,
    lineageRevisionPresent: true,
    auditCount: audits.length,
    outboxCount: events.length
  };
}
