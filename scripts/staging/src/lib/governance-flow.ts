import type {
  CommerceExecutionReconciliationCaseResource,
  CommerceExecutionReconciliationCaseResponse,
  CommerceExecutionReconciliationEvidenceCommandResponse,
  CommerceExecutionRetryAuthorizationResource,
  CommerceExecutionRetryAuthorizationResponse,
  CommerceExecutionRetryEvidenceCommandResponse,
  CommerceExecutionSuccessorReleaseResponse,
  CommerceExecutionTicketLineageResource,
  CommerceExecutionTicketLineageResponse,
  CommerceExecutionTicketResource,
  CommerceExecutionTicketResponse
} from "@omnicommerce/contracts";

import { deterministicUuid } from "../run-identity.js";
import { responseData, StagingApiClient } from "./api-client.js";

export type HumanConfirmation = "RECONCILIATION_FAILED" | "RETRY_APPROVAL" | "SUCCESSOR_RELEASE";

export interface HumanConfirmationSet {
  reconciliationFailed: boolean;
  retryApproval: boolean;
  release: boolean;
}

export interface GovernedSuccessor {
  case: CommerceExecutionReconciliationCaseResource;
  authorization: CommerceExecutionRetryAuthorizationResource;
  successorTicket: CommerceExecutionTicketResource;
  lineage: CommerceExecutionTicketLineageResource;
}

export function requireHumanConfirmation(
  confirmation: HumanConfirmation,
  confirmations: HumanConfirmationSet
): void {
  const granted = confirmation === "RECONCILIATION_FAILED"
    ? confirmations.reconciliationFailed
    : confirmation === "RETRY_APPROVAL"
      ? confirmations.retryApproval
      : confirmations.release;
  if (!granted) throw new Error(`HUMAN_CONFIRMATION_REQUIRED:${confirmation}`);
}

function key(runId: string, purpose: string): string {
  return deterministicUuid(runId, `api.${purpose}`);
}

function observedAfter(networkStartedAt: string): string {
  return new Date(Math.max(Date.now(), Date.parse(networkStartedAt) + 1)).toISOString();
}

export async function governUnknownToReleasedSuccessor(
  api: StagingApiClient,
  runId: string,
  label: string,
  ticketId: string,
  networkStartedAt: string,
  confirmations: HumanConfirmationSet
): Promise<GovernedSuccessor> {
  const prefix = `governance.${label}`;
  const ticketBefore = await api.get<CommerceExecutionTicketResponse>(`/api/v1/commerce-execution-tickets/${ticketId}`);
  const unknownTicket = responseData<CommerceExecutionTicketResource>(ticketBefore);
  if (unknownTicket.status !== "UNKNOWN" || ticketBefore.etag === null) throw new Error("Only an UNKNOWN Ticket can enter CW005A governance.");
  const opened = await api.command<CommerceExecutionReconciliationCaseResponse>(
    `/api/v1/commerce-execution-tickets/${ticketId}/reconciliation-case`, {},
    { idempotencyKey: key(runId, `${prefix}.case.open`), ifMatch: ticketBefore.etag, expectedStatus: 201 }
  );
  const openedCase = responseData<CommerceExecutionReconciliationCaseResource>(opened);
  await api.command<CommerceExecutionReconciliationEvidenceCommandResponse>(
    `/api/v1/commerce-execution-reconciliation-cases/${openedCase.id}/evidence`,
    {
      sourceType: "PARTNER_SUPPORT",
      observedOutcome: "FAILED",
      observedAt: observedAfter(networkStartedAt),
      sourceReference: `cw005a/${runId}/${label}/reconciliation`,
      summary: "Synthetic staging operator recorded a bounded failed outcome after Partner receipt review."
    },
    { idempotencyKey: key(runId, `${prefix}.case.evidence`), ifMatch: '"v1"', expectedStatus: 201 }
  );
  requireHumanConfirmation("RECONCILIATION_FAILED", confirmations);
  const resolved = await api.command<CommerceExecutionReconciliationCaseResponse>(
    `/api/v1/commerce-execution-reconciliation-cases/${openedCase.id}/resolve`,
    { outcome: "FAILED", resolutionReason: "Human confirmed the synthetic staging execution did not complete remotely." },
    { idempotencyKey: key(runId, `${prefix}.case.resolve`), ifMatch: '"v2"' }
  );
  const resolvedCase = responseData<CommerceExecutionReconciliationCaseResource>(resolved);
  if (resolvedCase.status !== "RESOLVED_FAILED") throw new Error("Reconciliation did not reach RESOLVED_FAILED.");
  const reconciledTicketResult = await api.get<CommerceExecutionTicketResponse>(`/api/v1/commerce-execution-tickets/${ticketId}`);
  const reconciledTicket = responseData<CommerceExecutionTicketResource>(reconciledTicketResult);
  if (reconciledTicket.status !== "RECONCILED_FAILED" || reconciledTicketResult.etag === null) throw new Error("Ticket did not reach RECONCILED_FAILED.");
  const openedAuthorizationResult = await api.command<CommerceExecutionRetryAuthorizationResponse>(
    `/api/v1/commerce-execution-tickets/${ticketId}/retry-authorization`, {},
    { idempotencyKey: key(runId, `${prefix}.authorization.open`), ifMatch: reconciledTicketResult.etag, expectedStatus: 201 }
  );
  const openedAuthorization = responseData<CommerceExecutionRetryAuthorizationResource>(openedAuthorizationResult);
  await api.command<CommerceExecutionRetryEvidenceCommandResponse>(
    `/api/v1/commerce-execution-retry-authorizations/${openedAuthorization.id}/evidence`,
    {
      sourceType: "PARTNER_SUPPORT",
      safetyClaim: "REMOTE_CONFIRMED_NOT_APPLIED",
      observedAt: observedAfter(networkStartedAt),
      sourceReference: `cw005a/${runId}/${label}/retry-safety`,
      summary: "Synthetic Partner operator authoritatively confirmed that the ambiguous request was not applied."
    },
    { idempotencyKey: key(runId, `${prefix}.authorization.evidence`), ifMatch: '"v1"', expectedStatus: 201 }
  );
  await api.command<CommerceExecutionRetryAuthorizationResponse>(
    `/api/v1/commerce-execution-retry-authorizations/${openedAuthorization.id}/submit`,
    { submissionReason: "Submit bounded synthetic retry authorization for explicit human review." },
    { idempotencyKey: key(runId, `${prefix}.authorization.submit`), ifMatch: '"v2"' }
  );
  requireHumanConfirmation("RETRY_APPROVAL", confirmations);
  const approvedResult = await api.command<CommerceExecutionRetryAuthorizationResponse>(
    `/api/v1/commerce-execution-retry-authorizations/${openedAuthorization.id}/review`,
    { decision: "APPROVE", reviewReason: "Human approved retry only after authoritative synthetic Partner evidence." },
    { idempotencyKey: key(runId, `${prefix}.authorization.approve`), ifMatch: '"v3"' }
  );
  const approved = responseData<CommerceExecutionRetryAuthorizationResource>(approvedResult);
  if (approved.status !== "APPROVED") throw new Error("Retry Authorization did not reach APPROVED.");
  const consumedResult = await api.command<CommerceExecutionRetryAuthorizationResponse>(
    `/api/v1/commerce-execution-retry-authorizations/${openedAuthorization.id}/consume`,
    { consumptionReason: "Create one HELD synthetic Successor for explicit human release." },
    { idempotencyKey: key(runId, `${prefix}.authorization.consume`), ifMatch: '"v4"' }
  );
  const consumed = responseData<CommerceExecutionRetryAuthorizationResource>(consumedResult);
  if (consumed.status !== "CONSUMED" || consumed.successorTicketId === null) throw new Error("Retry Authorization did not create its permanent Successor.");
  const heldLineageResult = await api.get<CommerceExecutionTicketLineageResponse>(`/api/v1/commerce-execution-tickets/${consumed.successorTicketId}/lineage`);
  const heldLineage = responseData<CommerceExecutionTicketLineageResource>(heldLineageResult);
  if (heldLineage.kind !== "SUCCESSOR" || heldLineage.releaseState !== "HELD" || heldLineage.version !== 1) throw new Error("New Successor was not HELD v1.");
  requireHumanConfirmation("SUCCESSOR_RELEASE", confirmations);
  const releasedResult = await api.command<CommerceExecutionSuccessorReleaseResponse>(
    `/api/v1/commerce-execution-tickets/${consumed.successorTicketId}/release`,
    { releaseReason: "Human explicitly armed the synthetic Successor after reviewing the complete governance chain." },
    { idempotencyKey: key(runId, `${prefix}.successor.release`), ifMatch: '"v1"' }
  );
  const released = responseData<{ releaseState: string; version: number }>(releasedResult);
  if (released.releaseState !== "RELEASED" || released.version !== 2) throw new Error("Successor release did not reach RELEASED v2.");
  const lineageResult = await api.get<CommerceExecutionTicketLineageResponse>(`/api/v1/commerce-execution-tickets/${consumed.successorTicketId}/lineage`);
  const lineage = responseData<CommerceExecutionTicketLineageResource>(lineageResult);
  const successorTicketResult = await api.get<CommerceExecutionTicketResponse>(`/api/v1/commerce-execution-tickets/${consumed.successorTicketId}`);
  const successorTicket = responseData<CommerceExecutionTicketResource>(successorTicketResult);
  if (successorTicket.status !== "QUEUED" || successorTicket.version !== 1 || lineage.releaseState !== "RELEASED" || lineage.version !== 2) {
    throw new Error("Released Successor does not preserve QUEUED Ticket v1 / RELEASED Lineage v2.");
  }
  return { case: resolvedCase, authorization: consumed, successorTicket, lineage };
}
