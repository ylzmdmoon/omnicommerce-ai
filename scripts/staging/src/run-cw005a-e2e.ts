import type {
  CommerceExecutionAttemptCommandResponse,
  CommerceExecutionAttemptResource,
  CommerceExecutionReconciliationCaseResource,
  CommerceExecutionReconciliationCaseResponse,
  CommerceExecutionRetryAuthorizationResource,
  CommerceExecutionRetryAuthorizationResponse,
  CommerceExecutionTicketLineageResource,
  CommerceExecutionTicketResource,
  CommerceExecutionTicketResponse
} from "@omnicommerce/contracts";
import { PrismaClient } from "@prisma/client";

import { buildBusinessSource, createQueuedExecution, executeQueuedTicket, type ExecutedTicket, type QueuedExecution } from "./lib/business-flow.js";
import { governUnknownToReleasedSuccessor, type GovernedSuccessor, type HumanConfirmationSet } from "./lib/governance-flow.js";
import { PartnerControlClient } from "./lib/partner-client.js";
import { ApiProblemError, responseData, StagingApiClient } from "./lib/api-client.js";
import { assertConnectedDatabase, assertExecutionEvidence, assertGovernanceEvidence, type SafeDatabaseAssertionResult, type SafeGovernanceAssertionResult } from "./lib/read-only-assertions.js";
import { requireRunId } from "./run-identity.js";
import { databaseNameFromUrl, requireHttpsOrigin } from "./staging-environment.js";

export type ScenarioName = "success" | "failed" | "unknown" | "retry-success" | "generation2" | "all";

export interface ExternalE2eConfig {
  runId: string;
  scenario: ScenarioName;
  apiBaseUrl: URL;
  partnerBaseUrl: URL;
  partnerHost: string;
  partnerAdminBearer: string;
  organizationId: string;
  memberId: string;
  learningId: string;
  userEmail: string;
  userPassword: string;
  credentialRef: string;
  requestTimeoutMs: number;
  ambiguousTimeoutMs: number;
  assertionDatabaseUrl: string;
  expectedDatabaseName: string;
  confirmations: HumanConfirmationSet;
}

export interface SafeScenarioResult {
  scenario: string;
  ticketIds: string[];
  attemptStatuses: string[];
  ticketStatuses: string[];
  resultCodes: string[];
  receiptCounts: number[];
  governance?: Array<{
    caseId: string;
    caseStatus: string;
    authorizationId: string;
    authorizationStatus: string;
    lineageId: string;
    releaseState: string;
  }>;
  generation2AttemptCount?: 0;
  generation2Lineage?: Pick<CommerceExecutionTicketLineageResource, "generation" | "rootTicketId" | "predecessorTicketId" | "releaseState">;
}

async function verifyGovernedHistory(
  api: StagingApiClient,
  ticketId: string,
  governed: GovernedSuccessor
): Promise<{ ticket: CommerceExecutionTicketResource; attempt: CommerceExecutionAttemptResource; case: CommerceExecutionReconciliationCaseResource; authorization: CommerceExecutionRetryAuthorizationResource }> {
  const [ticketResult, attemptResult, caseResult, authorizationResult] = await Promise.all([
    api.get<CommerceExecutionTicketResponse>(`/api/v1/commerce-execution-tickets/${ticketId}`),
    api.get<CommerceExecutionAttemptCommandResponse>(`/api/v1/commerce-execution-tickets/${ticketId}/attempt`),
    api.get<CommerceExecutionReconciliationCaseResponse>(`/api/v1/commerce-execution-reconciliation-cases/${governed.case.id}`),
    api.get<CommerceExecutionRetryAuthorizationResponse>(`/api/v1/commerce-execution-retry-authorizations/${governed.authorization.id}`)
  ]);
  const value = {
    ticket: responseData<CommerceExecutionTicketResource>(ticketResult),
    attempt: responseData<CommerceExecutionAttemptResource>(attemptResult),
    case: responseData<CommerceExecutionReconciliationCaseResource>(caseResult),
    authorization: responseData<CommerceExecutionRetryAuthorizationResource>(authorizationResult)
  };
  if (
    value.ticket.status !== "RECONCILED_FAILED" ||
    value.attempt.status !== "UNKNOWN" ||
    value.case.status !== "RESOLVED_FAILED" ||
    value.authorization.status !== "CONSUMED"
  ) throw new Error("Governed predecessor history changed after Successor creation/execution.");
  return value;
}

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const MACHINE_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;
const SCENARIOS = new Set<ScenarioName>(["success", "failed", "unknown", "retry-success", "generation2", "all"]);

function required(environment: NodeJS.ProcessEnv, key: string): string {
  const value = environment[key];
  if (value === undefined || value.length === 0) throw new Error(`${key} is required for explicit external E2E.`);
  return value;
}

function secret(environment: NodeJS.ProcessEnv, key: string): string {
  const value = required(environment, key);
  if (value.length < 32) throw new Error(`${key} must contain at least 32 characters.`);
  return value;
}

function uuid(environment: NodeJS.ProcessEnv, key: string): string {
  const value = required(environment, key);
  if (!UUID_PATTERN.test(value)) throw new Error(`${key} must be a UUID.`);
  return value;
}

function boundedTimeout(environment: NodeJS.ProcessEnv): number {
  const value = Number(environment.CW005A_REQUEST_TIMEOUT_MS ?? "3000");
  if (!Number.isInteger(value) || value < 1000 || value > 30_000) throw new Error("CW005A_REQUEST_TIMEOUT_MS must be 1000-30000.");
  return value;
}

export function parseScenarioArguments(arguments_: readonly string[]): { scenario: ScenarioName; confirmations: HumanConfirmationSet } {
  let scenario: ScenarioName = "all";
  const confirmations: HumanConfirmationSet = { reconciliationFailed: false, retryApproval: false, release: false };
  for (let index = 0; index < arguments_.length; index += 1) {
    const argument = arguments_[index];
    if (argument === "--") continue;
    if (argument === "--scenario") {
      const candidate = arguments_[index + 1];
      if (candidate === undefined || !SCENARIOS.has(candidate as ScenarioName)) throw new Error("--scenario is invalid.");
      scenario = candidate as ScenarioName;
      index += 1;
    } else if (argument === "--confirm-reconciliation-failed") confirmations.reconciliationFailed = true;
    else if (argument === "--confirm-retry-approval") confirmations.retryApproval = true;
    else if (argument === "--confirm-release") confirmations.release = true;
    else throw new Error(`Unknown CW005A argument: ${argument}`);
  }
  return { scenario, confirmations };
}

export function loadExternalE2eConfig(
  environment: NodeJS.ProcessEnv,
  arguments_: readonly string[]
): ExternalE2eConfig | null {
  if (environment.CW005A_EXTERNAL_E2E !== "1") return null;
  const { scenario, confirmations } = parseScenarioArguments(arguments_);
  const apiBaseUrl = requireHttpsOrigin(required(environment, "CW005A_API_BASE_URL"), "CW005A_API_BASE_URL");
  const partnerBaseUrl = requireHttpsOrigin(required(environment, "CW005A_PARTNER_BASE_URL"), "CW005A_PARTNER_BASE_URL");
  const partnerHost = required(environment, "CW005A_EXPECTED_PARTNER_HOST").normalize("NFKC").trim().toLowerCase();
  if (partnerBaseUrl.hostname !== partnerHost) throw new Error("CW005A_PARTNER_BASE_URL host must exactly match CW005A_EXPECTED_PARTNER_HOST.");
  const credentialRef = required(environment, "CW005A_PARTNER_CREDENTIAL_REF").normalize("NFKC").trim().toLowerCase();
  if (!MACHINE_KEY_PATTERN.test(credentialRef)) throw new Error("CW005A_PARTNER_CREDENTIAL_REF must be an accepted machine key.");
  const requestTimeoutMs = boundedTimeout(environment);
  const ambiguousTimeoutMs = Number(environment.CW005A_PARTNER_AMBIGUOUS_TIMEOUT_MS ?? String(requestTimeoutMs + 5000));
  if (!Number.isInteger(ambiguousTimeoutMs) || ambiguousTimeoutMs <= requestTimeoutMs || ambiguousTimeoutMs > 300_000) {
    throw new Error("Partner ambiguous timeout must exceed the D2B Profile timeout and remain <=300000ms.");
  }
  const assertionDatabaseUrl = required(environment, "CW005A_ASSERT_DATABASE_URL");
  const expectedDatabaseName = required(environment, "CW005A_EXPECTED_DATABASE_NAME");
  if (databaseNameFromUrl(assertionDatabaseUrl) !== expectedDatabaseName) {
    throw new Error("CW005A_ASSERT_DATABASE_URL must name CW005A_EXPECTED_DATABASE_NAME exactly.");
  }
  return {
    runId: requireRunId(environment.CW005A_RUN_ID),
    scenario,
    apiBaseUrl,
    partnerBaseUrl,
    partnerHost,
    partnerAdminBearer: secret(environment, "CW005A_PARTNER_ADMIN_BEARER"),
    organizationId: uuid(environment, "CW005A_ORGANIZATION_ID"),
    memberId: uuid(environment, "CW005A_MEMBER_ID"),
    learningId: uuid(environment, "CW005A_LEARNING_ID"),
    userEmail: required(environment, "CW005A_STAGING_USER_EMAIL"),
    userPassword: required(environment, "CW005A_STAGING_USER_PASSWORD"),
    credentialRef,
    requestTimeoutMs,
    ambiguousTimeoutMs,
    assertionDatabaseUrl,
    expectedDatabaseName,
    confirmations
  };
}

function safeExecutionResult(scenario: string, values: readonly ExecutedTicket[]): SafeScenarioResult {
  return {
    scenario,
    ticketIds: values.map(({ ticket }) => ticket.id),
    attemptStatuses: values.map(({ attempt }) => attempt.status),
    ticketStatuses: values.map(({ ticket }) => ticket.status),
    resultCodes: values.map(({ attempt }) => attempt.resultCode ?? "NULL"),
    receiptCounts: values.map(({ receipts }) => receipts.length)
  };
}

async function unknownExecution(
  api: StagingApiClient,
  partner: PartnerControlClient,
  config: ExternalE2eConfig,
  source: Awaited<ReturnType<typeof buildBusinessSource>>,
  label: string,
  replay: "DIFFERENT_KEY" | "NONE"
): Promise<{ queued: QueuedExecution; executed: ExecutedTicket }> {
  const queued = await createQueuedExecution(api, config.runId, label, config.memberId, source);
  const executed = await executeQueuedTicket(api, partner, config.runId, label, queued, "AMBIGUOUS_TIMEOUT", {
    ticketStatus: "UNKNOWN",
    attemptStatus: "UNKNOWN",
    resultCode: "TRANSPORT_TIMEOUT"
  }, { replay, timeoutMs: config.ambiguousTimeoutMs });
  return { queued, executed };
}

async function runSuccess(
  api: StagingApiClient,
  partner: PartnerControlClient,
  config: ExternalE2eConfig,
  source: Awaited<ReturnType<typeof buildBusinessSource>>
): Promise<SafeScenarioResult> {
  const queued = await createQueuedExecution(api, config.runId, "success", config.memberId, source);
  const executed = await executeQueuedTicket(api, partner, config.runId, "success", queued, "SUCCESS", {
    ticketStatus: "SUCCEEDED",
    attemptStatus: "SUCCEEDED",
    resultCode: "REMOTE_SUCCESS"
  }, { replay: "SAME_KEY" });
  if (executed.attempt.externalReference === null || !executed.attempt.externalReference.startsWith("cw005a-")) {
    throw new Error("SUCCESS scenario did not return its deterministic safe external reference.");
  }
  return safeExecutionResult("success", [executed]);
}

async function runFailed(
  api: StagingApiClient,
  partner: PartnerControlClient,
  config: ExternalE2eConfig,
  source: Awaited<ReturnType<typeof buildBusinessSource>>
): Promise<SafeScenarioResult> {
  const clientQueued = await createQueuedExecution(api, config.runId, "failed-400", config.memberId, source);
  const clientError = await executeQueuedTicket(api, partner, config.runId, "failed-400", clientQueued, "CLIENT_ERROR", {
    ticketStatus: "FAILED", attemptStatus: "FAILED", resultCode: "REMOTE_4XX"
  }, { replay: "DIFFERENT_KEY" });
  const serverQueued = await createQueuedExecution(api, config.runId, "failed-503", config.memberId, source);
  const serverError = await executeQueuedTicket(api, partner, config.runId, "failed-503", serverQueued, "SERVER_ERROR", {
    ticketStatus: "FAILED", attemptStatus: "FAILED", resultCode: "REMOTE_5XX"
  }, { replay: "DIFFERENT_KEY" });
  return safeExecutionResult("failed", [clientError, serverError]);
}

async function runRetrySuccess(
  api: StagingApiClient,
  partner: PartnerControlClient,
  config: ExternalE2eConfig,
  source: Awaited<ReturnType<typeof buildBusinessSource>>,
  primary?: { queued: QueuedExecution; executed: ExecutedTicket }
): Promise<SafeScenarioResult> {
  const original = primary ?? await unknownExecution(api, partner, config, source, "unknown-primary", "DIFFERENT_KEY");
  const networkStartedAt = original.executed.attempt.networkStartedAt;
  if (networkStartedAt === null) throw new Error("UNKNOWN primary is missing networkStartedAt.");
  const governed = await governUnknownToReleasedSuccessor(api, config.runId, "retry-success-primary", original.queued.ticketId, networkStartedAt, config.confirmations);
  const successor = await executeQueuedTicket(api, partner, config.runId, "retry-success-generation1", {
    ticketId: governed.successorTicket.id,
    ticketEtag: '"v1"'
  }, "SUCCESS", { ticketStatus: "SUCCEEDED", attemptStatus: "SUCCEEDED", resultCode: "REMOTE_SUCCESS" }, { replay: "SAME_KEY" });
  if (successor.receipts[0]?.executionKey !== governed.successorTicket.id) throw new Error("Successor Partner identity is not the Successor Ticket id.");
  const history = await verifyGovernedHistory(api, original.queued.ticketId, governed);
  const result = safeExecutionResult("retry-success", [original.executed, successor]);
  return {
    ...result,
    ticketStatuses: [history.ticket.status, successor.ticket.status],
    attemptStatuses: [history.attempt.status, successor.attempt.status],
    governance: [{
      caseId: history.case.id,
      caseStatus: history.case.status,
      authorizationId: history.authorization.id,
      authorizationStatus: history.authorization.status,
      lineageId: governed.lineage.id,
      releaseState: governed.lineage.releaseState
    }]
  };
}

async function runGeneration2(
  api: StagingApiClient,
  partner: PartnerControlClient,
  config: ExternalE2eConfig,
  source: Awaited<ReturnType<typeof buildBusinessSource>>
): Promise<SafeScenarioResult> {
  const primary = await unknownExecution(api, partner, config, source, "generation2-primary", "DIFFERENT_KEY");
  if (primary.executed.attempt.networkStartedAt === null) throw new Error("Generation-2 primary is missing networkStartedAt.");
  const generation1 = await governUnknownToReleasedSuccessor(api, config.runId, "generation2-primary", primary.queued.ticketId, primary.executed.attempt.networkStartedAt, config.confirmations);
  const generation1Execution = await executeQueuedTicket(api, partner, config.runId, "generation2-generation1", {
    ticketId: generation1.successorTicket.id, ticketEtag: '"v1"'
  }, "AMBIGUOUS_TIMEOUT", { ticketStatus: "UNKNOWN", attemptStatus: "UNKNOWN", resultCode: "TRANSPORT_TIMEOUT" }, { replay: "DIFFERENT_KEY", timeoutMs: config.ambiguousTimeoutMs });
  if (generation1Execution.attempt.networkStartedAt === null) throw new Error("Generation 1 UNKNOWN is missing networkStartedAt.");
  const generation2 = await governUnknownToReleasedSuccessor(api, config.runId, "generation2-generation1", generation1.successorTicket.id, generation1Execution.attempt.networkStartedAt, config.confirmations);
  if (
    generation2.lineage.generation !== 2 ||
    generation2.lineage.rootTicketId !== primary.queued.ticketId ||
    generation2.lineage.predecessorTicketId !== generation1.successorTicket.id ||
    generation2.lineage.releaseState !== "RELEASED"
  ) throw new Error("Generation 2 recursive lineage does not match its original root and Generation 1 predecessor.");
  const generation2Receipts = await partner.receipts(generation2.successorTicket.id);
  if (generation2Receipts.length !== 0) throw new Error("Generation 2 was sent automatically; CW005A is fail-closed.");
  const [primaryHistory, generation1History] = await Promise.all([
    verifyGovernedHistory(api, primary.queued.ticketId, generation1),
    verifyGovernedHistory(api, generation1.successorTicket.id, generation2)
  ]);
  const result = safeExecutionResult("generation2", [primary.executed, generation1Execution]);
  return {
    ...result,
    ticketIds: [...result.ticketIds, generation2.successorTicket.id],
    ticketStatuses: [primaryHistory.ticket.status, generation1History.ticket.status, generation2.successorTicket.status],
    attemptStatuses: [primaryHistory.attempt.status, generation1History.attempt.status, "NO_ATTEMPT"],
    resultCodes: [...result.resultCodes, "NOT_EXECUTED"],
    receiptCounts: [...result.receiptCounts, 0],
    governance: [
      {
        caseId: primaryHistory.case.id,
        caseStatus: primaryHistory.case.status,
        authorizationId: primaryHistory.authorization.id,
        authorizationStatus: primaryHistory.authorization.status,
        lineageId: generation1.lineage.id,
        releaseState: generation1.lineage.releaseState
      },
      {
        caseId: generation1History.case.id,
        caseStatus: generation1History.case.status,
        authorizationId: generation1History.authorization.id,
        authorizationStatus: generation1History.authorization.status,
        lineageId: generation2.lineage.id,
        releaseState: generation2.lineage.releaseState
      }
    ],
    generation2AttemptCount: 0,
    generation2Lineage: {
      generation: generation2.lineage.generation,
      rootTicketId: generation2.lineage.rootTicketId,
      predecessorTicketId: generation2.lineage.predecessorTicketId,
      releaseState: generation2.lineage.releaseState
    }
  };
}

export async function runExternalE2e(config: ExternalE2eConfig): Promise<{
  results: readonly SafeScenarioResult[];
  databaseAssertions: readonly SafeDatabaseAssertionResult[];
  governanceAssertions: readonly SafeGovernanceAssertionResult[];
}> {
  const api = new StagingApiClient({ baseUrl: config.apiBaseUrl });
  const partner = new PartnerControlClient(config.partnerBaseUrl, config.partnerAdminBearer, config.partnerHost);
  await api.login({ email: config.userEmail, password: config.userPassword, organizationId: config.organizationId });
  const source = await buildBusinessSource(api, {
    runId: config.runId,
    learningId: config.learningId,
    memberId: config.memberId,
    partnerHost: config.partnerHost,
    credentialRef: config.credentialRef,
    requestTimeoutMs: config.requestTimeoutMs
  });
  const results: SafeScenarioResult[] = [];
  if (config.scenario === "success" || config.scenario === "all") results.push(await runSuccess(api, partner, config, source));
  if (config.scenario === "failed" || config.scenario === "all") results.push(await runFailed(api, partner, config, source));
  let unknown: { queued: QueuedExecution; executed: ExecutedTicket } | undefined;
  if (config.scenario === "unknown" || config.scenario === "all") {
    unknown = await unknownExecution(api, partner, config, source, "unknown-primary", "DIFFERENT_KEY");
    results.push(safeExecutionResult("unknown", [unknown.executed]));
  }
  if (config.scenario === "retry-success" || config.scenario === "all") results.push(await runRetrySuccess(api, partner, config, source, unknown));
  if (config.scenario === "generation2" || config.scenario === "all") results.push(await runGeneration2(api, partner, config, source));
  const prisma = new PrismaClient({ datasourceUrl: config.assertionDatabaseUrl });
  try {
    await prisma.$connect();
    await assertConnectedDatabase(prisma, config.expectedDatabaseName);
    const ticketIds = [...new Set(results.flatMap(({ ticketIds: ids }) => ids))];
    const databaseAssertions = [];
    for (const ticketId of ticketIds) databaseAssertions.push(await assertExecutionEvidence(prisma, config.organizationId, ticketId));
    const governanceAssertions = [];
    for (const resource of results.flatMap(({ governance }) => governance ?? [])) {
      governanceAssertions.push(await assertGovernanceEvidence(prisma, config.organizationId, resource));
    }
    for (const result of results) {
      if (result.generation2AttemptCount === 0) {
        const generation2TicketId = result.ticketIds.at(-1);
        const assertion = databaseAssertions.find(({ ticketId }) => ticketId === generation2TicketId);
        if (assertion?.attemptCount !== 0) throw new Error("Generation 2 DB assertion found an unexpected Attempt.");
      }
    }
    return { results, databaseAssertions, governanceAssertions };
  } finally {
    await prisma.$disconnect();
  }
}

async function main(): Promise<void> {
  const config = loadExternalE2eConfig(process.env, process.argv.slice(2));
  if (config === null) {
    process.stdout.write(`${JSON.stringify({ stage: "CW-005A", externalPublicHttpsE2e: "NOT_RUN_CONFIG_REQUIRED" })}\n`);
    return;
  }
  const evidence = await runExternalE2e(config);
  process.stdout.write(`${JSON.stringify({ stage: "CW-005A", runId: config.runId, externalPublicHttpsE2e: "PASS", ...evidence })}\n`);
}

if (process.argv[1]?.endsWith("run-cw005a-e2e.ts") === true) {
  void main().catch((error: unknown) => {
    const safeRunId = process.env.CW005A_RUN_ID !== undefined && /^[a-z0-9][a-z0-9.-]{0,63}$/u.test(process.env.CW005A_RUN_ID)
      ? process.env.CW005A_RUN_ID
      : null;
    process.stderr.write(`${JSON.stringify({
      stage: "CW-005A",
      runId: safeRunId,
      currentStage: error instanceof ApiProblemError ? error.path : "external-e2e",
      status: "FAILED",
      httpStatus: error instanceof ApiProblemError ? error.status : null,
      problemCode: error instanceof ApiProblemError ? error.code : null,
      correlationId: error instanceof ApiProblemError ? error.correlationId : null,
      message: error instanceof Error ? error.message : "Unknown E2E failure"
    })}\n`);
    process.exitCode = 1;
  });
}
