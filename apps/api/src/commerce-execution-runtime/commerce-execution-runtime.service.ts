import { createHash, randomUUID } from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import type { CommerceExecutionAttemptCommandResponse, CommerceExecutionAttemptResource, CommerceExecutionAttemptResponse, TenantContext } from "@omnicommerce/contracts";
import {
  claimCommerceExecutionAttempt,
  completeCommerceExecutionAttempt,
  ExecutionRuntimeConflictError,
  ExecutionRuntimeNotFoundError,
  ExecutionRuntimeValidationError,
  failCommerceExecutionPreflight,
  getCommerceExecutionAttempt,
  getCommerceExecutionAttemptForTicket,
  IdempotencyConflictError,
  IdempotencyInProgressError,
  loadCommerceExecutionContext,
  loadCommerceExecutionRetryPostclaimContext,
  loadCommerceExecutionRetryPreclaimContext,
  markCommerceExecutionInFlight,
  OptimisticConcurrencyError,
  type SuccessorRetryExecutionContext
} from "@omnicommerce/database";
import type { CommerceExecutionAttempt } from "@prisma/client";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { codedConflict, concurrencyConflict, idempotencyConflict, idempotencyInProgress, resourceNotFound, validationFailed } from "../platform/platform.problem.js";
import type { ExecutionCredentialResolver } from "./credential-resolver.js";
import { CredentialResolverError } from "./credential-resolver.js";
import type { ExecutionDnsResolver } from "./dns-policy.js";
import { DnsPolicyError, resolveAndValidateHost } from "./dns-policy.js";
import type { ExecutionHttpsTransport } from "./https-transport.js";
import { ExecutionTransportError } from "./https-transport.js";
import { buildExecutionRequest, type BuiltExecutionRequest, RequestBuilderError } from "./request-builder.js";
import { parseExecutionResponse, ResponseParserError } from "./response-parser.js";
import { assertRetryRequestBaseline, assertRetryRequestSemantics, RetryRequestEquivalenceError } from "./retry-equivalence.js";

export const EXECUTION_DNS_RESOLVER = Symbol("EXECUTION_DNS_RESOLVER");
export const EXECUTION_CREDENTIAL_RESOLVER = Symbol("EXECUTION_CREDENTIAL_RESOLVER");
export const EXECUTION_HTTPS_TRANSPORT = Symbol("EXECUTION_HTTPS_TRANSPORT");

type PreflightError = RequestBuilderError | ResponseParserError | DnsPolicyError | CredentialResolverError;

@Injectable()
export class CommerceExecutionRuntimeService {
  constructor(
    @Inject(AuthPrismaService) private readonly prisma: AuthPrismaService,
    @Inject(EXECUTION_DNS_RESOLVER) private readonly dnsResolver: ExecutionDnsResolver,
    @Inject(EXECUTION_CREDENTIAL_RESOLVER) private readonly credentialResolver: ExecutionCredentialResolver,
    @Inject(EXECUTION_HTTPS_TRANSPORT) private readonly transport: ExecutionHttpsTransport
  ) {}

  async executeOnce(tenant: TenantContext, idempotencyKey: string, ticketId: string, expectedVersion: number): Promise<CommerceExecutionAttemptCommandResponse> {
    let preclaimRetryRequest: BuiltExecutionRequest | null = null;
    const preclaimRetryContext = await this.database(() => loadCommerceExecutionRetryPreclaimContext(this.prisma, tenant, ticketId));
    if (preclaimRetryContext !== null) {
      try { preclaimRetryRequest = this.retryRequests(preclaimRetryContext).successor; }
      catch (error) { throw this.httpError(error); }
    }
    let claim;
    try { claim = await claimCommerceExecutionAttempt(this.prisma, tenant, idempotencyKey, { ticketId, expectedVersion, leaseOwner: `api-${randomUUID()}`, leaseDurationMs: 60_000 }); } catch (error) { throw this.httpError(error); }
    let current = await this.database(() => getCommerceExecutionAttempt(this.prisma, tenant, claim.attemptId));
    if (["SUCCEEDED", "FAILED", "UNKNOWN"].includes(current.status)) return response(tenant, current);
    if (current.status !== "CLAIMED") throw codedConflict("EXECUTION_ALREADY_IN_FLIGHT", "Execution already in flight", "The permanent Attempt has already crossed the network boundary.");
    const context = await this.database(() => loadCommerceExecutionContext(this.prisma, tenant, current.id));
    const leaseToken = context.attempt.leaseToken;

    let built: ReturnType<typeof buildExecutionRequest>;
    try {
      const retryContext = await loadCommerceExecutionRetryPostclaimContext(this.prisma, tenant, current.id);
      if (retryContext === null) {
        built = buildExecutionRequest(context.attempt.requestBuilderKey, { ticket: context.ticket, dispatch: context.dispatch, lines: context.lines });
      } else {
        const retry = this.retryRequests(retryContext);
        if (preclaimRetryRequest !== null && (retry.successor.bodyHash !== preclaimRetryRequest.bodyHash || retry.successor.bytes !== preclaimRetryRequest.bytes)) {
          throw new RetryRequestEquivalenceError("RETRY_REQUEST_SEMANTIC_MISMATCH", "The Successor request changed between pre-claim and post-claim verification.");
        }
        built = retry.successor;
      }
      if (context.attempt.responseParserKey !== "generic.reference.v1") throw new ResponseParserError("UNSUPPORTED_RESPONSE_PARSER");
    } catch (error) {
      if (error instanceof ExecutionRuntimeConflictError || error instanceof RetryRequestEquivalenceError) return response(tenant, await this.fail(tenant, current.id, leaseToken, error.code));
      if (error instanceof RequestBuilderError || error instanceof ResponseParserError) return response(tenant, await this.preflightFailure(tenant, current.id, leaseToken, error));
      throw this.httpError(error);
    }
    if (built.bytes > context.profile.maxRequestBytes) return response(tenant, await this.fail(tenant, current.id, leaseToken, "REQUEST_TOO_LARGE", built));

    let resolved;
    try { resolved = await resolveAndValidateHost(this.dnsResolver, context.profile.host); } catch (error) { return response(tenant, await this.preflightFailure(tenant, current.id, leaseToken, error as PreflightError, built)); }
    let bearerToken: string | null = null;
    if (context.profile.authMode === "BEARER_TOKEN") {
      try { bearerToken = await this.credentialResolver.resolve(context.profile.credentialRef!); } catch (error) { return response(tenant, await this.preflightFailure(tenant, current.id, leaseToken, error as PreflightError, built, resolved)); }
    }

    try {
      current = await markCommerceExecutionInFlight(this.prisma, tenant, { attemptId: current.id, leaseToken, leaseDurationMs: Math.min(60_000, Math.max(15_000, context.profile.requestTimeoutMs + 15_000)), requestBodyHash: built.bodyHash, requestBytes: built.bytes, resolvedAddress: resolved.address, resolvedAddressFamily: resolved.family });
    } catch (error) {
      if (error instanceof ExecutionRuntimeConflictError && error.code === "PROFILE_NO_LONGER_ACTIVE") return response(tenant, await this.fail(tenant, current.id, leaseToken, "PROFILE_NO_LONGER_ACTIVE", built, resolved));
      throw this.httpError(error);
    }

    let remote;
    try { remote = await this.transport.send({ host: context.profile.host, path: context.profile.path, pinnedAddress: resolved.address, pinnedAddressFamily: resolved.family, ticketId: context.ticket.id, body: built.body, bearerToken, timeoutMs: context.profile.requestTimeoutMs, maxResponseBytes: context.profile.maxResponseBytes }); }
    catch (error) { bearerToken = null; current = await this.database(() => completeCommerceExecutionAttempt(this.prisma, tenant, { attemptId: current.id, leaseToken, status: "UNKNOWN", resultCode: error instanceof ExecutionTransportError ? error.code : "TRANSPORT_ERROR" })); return response(tenant, current); }
    bearerToken = null;
    const responseBodyHash = createHash("sha256").update(remote.body).digest("hex");
    let parsed;
    try { parsed = parseExecutionResponse(context.attempt.responseParserKey, remote); }
    catch { current = await this.database(() => completeCommerceExecutionAttempt(this.prisma, tenant, { attemptId: current.id, leaseToken, status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED", responseStatusCode: remote.statusCode, responseBodyHash, responseBytes: remote.body.byteLength })); return response(tenant, current); }
    current = await this.database(() => completeCommerceExecutionAttempt(this.prisma, tenant, { attemptId: current.id, leaseToken, status: parsed.status, resultCode: parsed.resultCode, responseStatusCode: remote.statusCode, responseBodyHash, responseBytes: remote.body.byteLength, externalReference: parsed.externalReference }));
    return response(tenant, current);
  }

  async attempt(tenant: TenantContext, id: string): Promise<CommerceExecutionAttemptResponse> { return response(tenant, await this.database(() => getCommerceExecutionAttempt(this.prisma, tenant, id))); }
  async ticketAttempt(tenant: TenantContext, ticketId: string): Promise<CommerceExecutionAttemptResponse> { return response(tenant, await this.database(() => getCommerceExecutionAttemptForTicket(this.prisma, tenant, ticketId))); }

  private retryRequests(context: SuccessorRetryExecutionContext): { predecessor: BuiltExecutionRequest; successor: BuiltExecutionRequest } {
    let predecessor: BuiltExecutionRequest;
    try {
      predecessor = buildExecutionRequest(context.predecessorAttempt.requestBuilderKey, { ticket: context.predecessorTicket, dispatch: context.dispatch, lines: context.lines });
    } catch {
      throw new RetryRequestEquivalenceError("RETRY_REQUEST_BASELINE_MISMATCH", "The predecessor request builder can no longer reconstruct the frozen request.");
    }
    assertRetryRequestBaseline(predecessor, context.predecessorAttempt.requestBodyHash, context.predecessorAttempt.requestBytes);
    let successor: BuiltExecutionRequest;
    try {
      successor = buildExecutionRequest(context.predecessorAttempt.requestBuilderKey, { ticket: context.successorTicket, dispatch: context.dispatch, lines: context.lines });
    } catch {
      throw new RetryRequestEquivalenceError("RETRY_REQUEST_SEMANTIC_MISMATCH", "The Successor request cannot be built from the predecessor's frozen builder contract.");
    }
    assertRetryRequestSemantics(predecessor, successor, context.predecessorTicket.id, context.successorTicket.id);
    return { predecessor, successor };
  }

  private async preflightFailure(tenant: TenantContext, attemptId: string, leaseToken: string, error: PreflightError, built?: ReturnType<typeof buildExecutionRequest>, resolved?: { address: string; family: 4 | 6 }): Promise<CommerceExecutionAttempt> { return this.fail(tenant, attemptId, leaseToken, error.code, built, resolved); }
  private async fail(tenant: TenantContext, attemptId: string, leaseToken: string, resultCode: string, built?: ReturnType<typeof buildExecutionRequest>, resolved?: { address: string; family: 4 | 6 }): Promise<CommerceExecutionAttempt> { return this.database(() => failCommerceExecutionPreflight(this.prisma, tenant, { attemptId, leaseToken, resultCode, ...(built === undefined ? {} : { requestBodyHash: built.bodyHash, requestBytes: built.bytes }), ...(resolved === undefined ? {} : { resolvedAddress: resolved.address, resolvedAddressFamily: resolved.family }) })); }
  private async database<T>(operation: () => Promise<T>): Promise<T> { try { return await operation(); } catch (error) { throw this.httpError(error); } }
  private httpError(error: unknown): unknown { if (error instanceof ExecutionRuntimeValidationError) return validationFailed(error.message); if (error instanceof ExecutionRuntimeNotFoundError) return resourceNotFound(error.message); if (error instanceof ExecutionRuntimeConflictError || error instanceof RetryRequestEquivalenceError) return codedConflict(error.code, "Execution runtime conflict", error.message); if (error instanceof OptimisticConcurrencyError) return concurrencyConflict(); if (error instanceof IdempotencyConflictError) return idempotencyConflict(); if (error instanceof IdempotencyInProgressError) return idempotencyInProgress(); return error; }
}

function resource(value: CommerceExecutionAttempt): CommerceExecutionAttemptResource { return { id: value.id, ticketId: value.ticketId, dispatchId: value.dispatchId, executionProfileId: value.executionProfileId, executionProfileVersion: value.executionProfileVersion, status: value.status, version: value.rowVersion, requestBodyHash: value.requestBodyHash, requestBytes: value.requestBytes, networkStartedAt: value.networkStartedAt?.toISOString() ?? null, responseStatusCode: value.responseStatusCode, responseBodyHash: value.responseBodyHash, responseBytes: value.responseBytes, externalReference: value.externalReference, resultCode: value.resultCode, claimedAt: value.claimedAt.toISOString(), completedAt: value.completedAt?.toISOString() ?? null, createdAt: value.createdAt.toISOString(), updatedAt: value.updatedAt.toISOString() }; }
function response(tenant: TenantContext, value: CommerceExecutionAttempt): CommerceExecutionAttemptResponse { return { data: resource(value), meta: { correlationId: tenant.correlationId } }; }
