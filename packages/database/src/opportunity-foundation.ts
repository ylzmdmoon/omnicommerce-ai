import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import {
  Prisma,
  type OpportunityAssessment,
  type OpportunityCandidate,
  type OpportunityHypothesis,
  type OpportunitySupportLink,
  type PrismaClient
} from "@prisma/client";

import { executeIdempotentKernelCommand } from "./platform-command.js";
import {
  canonicalJsonHash,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const HASH_PATTERN = /^[0-9a-f]{64}$/u;
const DOMAIN = "MARKET_INTELLIGENCE";
const EVENT_SOURCE = "/omnicommerce/market-intelligence";

export type OpportunitySupportSourceType =
  | "FACT_REVISION"
  | "EVIDENCE_REVISION"
  | "MARKET_OBSERVATION";
export type OpportunitySupportRelation =
  | "SUPPORTS"
  | "CONTRADICTS"
  | "CONTEXT_ONLY";
export type OpportunityCandidateStatus =
  | "PROPOSED"
  | "PENDING_REVIEW"
  | "ACCEPTED"
  | "REJECTED"
  | "EXPIRED";
export type OpportunityHypothesisStatus =
  | "DRAFT"
  | "READY_FOR_ASSESSMENT"
  | "ACTIVE"
  | "SUPPORTED"
  | "NOT_SUPPORTED"
  | "INCONCLUSIVE"
  | "RETIRED";

export interface OpportunitySupportReferenceInput {
  sourceType: OpportunitySupportSourceType;
  sourceId: string;
  sourceVersion: number;
  relation: OpportunitySupportRelation;
}

export interface CreateHumanOpportunityCandidateInput {
  marketId: string;
  segmentId?: string | null;
  proposedOwnerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  proposedSupportLinks: OpportunitySupportReferenceInput[];
}

interface NormalizedOpportunityCandidateContent {
  marketId: string;
  segmentId: string | null;
  proposedOwnerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  proposedSupportLinks: OpportunitySupportReferenceInput[];
}

export interface CreateAIOpportunityCandidateInput {
  aiOutputCandidateId: string;
}

export interface VersionedOpportunityInput {
  id: string;
  expectedVersion: number;
}

export interface ReasonedOpportunityInput extends VersionedOpportunityInput {
  reason: string;
}

export interface AddOpportunitySupportLinkInput extends VersionedOpportunityInput {
  support: OpportunitySupportReferenceInput;
}

export interface CreateOpportunityAssessmentInput extends VersionedOpportunityInput {
  potentialScore: number;
  evidenceConfidenceScore: number;
  executionRiskScore: number;
  complianceBlocked: boolean;
  commercialThresholdMet: boolean;
  summary: string;
}

export interface AssessmentDecisionInput extends ReasonedOpportunityInput {
  assessmentId: string;
}

export interface ConcludeOpportunityHypothesisInput
  extends AssessmentDecisionInput {
  outcome: "SUPPORTED" | "NOT_SUPPORTED" | "INCONCLUSIVE";
}

export interface OpportunityCommandOptions {
  causationId?: string | null;
}

export type OpportunityCommandResult = {
  id: string;
  resourceType:
    | "OPPORTUNITY_CANDIDATE"
    | "OPPORTUNITY_HYPOTHESIS"
    | "OPPORTUNITY_SUPPORT_LINK"
    | "OPPORTUNITY_ASSESSMENT";
  status: string;
  aggregateVersion: number;
  correlationId: string;
  hypothesisId?: string;
  assessmentNo?: number;
};

export interface OpportunityCursorPageInput {
  limit?: number;
  cursor?: string;
}

export interface OpportunityCursorPage<T> {
  items: T[];
  nextCursor: string | null;
}

export class OpportunityValidationError extends Error {
  constructor(message: string, readonly code = "VALIDATION_FAILED") {
    super(message);
    this.name = "OpportunityValidationError";
  }
}

export class OpportunityInvalidReferenceError extends Error {
  constructor(message: string, readonly code = "INVALID_REFERENCE") {
    super(message);
    this.name = "OpportunityInvalidReferenceError";
  }
}

export class OpportunityNotFoundError extends Error {
  constructor(resource: string) {
    super(`${resource} was not found in the active organization.`);
    this.name = "OpportunityNotFoundError";
  }
}

export class OpportunityStateConflictError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "OpportunityStateConflictError";
  }
}

export class OpportunityConflictError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
    this.name = "OpportunityConflictError";
  }
}

function assertUuid(value: string, field: string): void {
  if (!UUID_PATTERN.test(value)) {
    throw new OpportunityValidationError(`${field} must be a UUID.`);
  }
}

function assertIdempotencyKey(value: string): void {
  if (value.length < 1 || value.length > 128 || !/^[\x21-\x7e]+$/u.test(value)) {
    throw new OpportunityValidationError("Idempotency-Key must contain 1-128 safe characters.");
  }
}

function assertExpectedVersionInput(value: number): void {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new OpportunityValidationError(
      "expectedVersion must be a positive safe integer."
    );
  }
}

function normalizedText(value: string, field: string, min: number, max: number): string {
  const normalized = value.normalize("NFKC").trim();
  if (normalized.length < min || normalized.length > max) {
    throw new OpportunityValidationError(`${field} must contain ${min}-${max} characters.`);
  }
  return normalized;
}

function assertIntegerScore(value: number, field: string): void {
  if (!Number.isInteger(value) || value < 0 || value > 100) {
    throw new OpportunityValidationError(`${field} must be an integer from 0 to 100.`);
  }
}

function supportSortKey(value: OpportunitySupportReferenceInput): string {
  return `${value.sourceType}:${value.sourceId}:${String(value.sourceVersion).padStart(12, "0")}:${value.relation}`;
}

function normalizeSupportReferences(
  values: OpportunitySupportReferenceInput[],
  requireSupports = true
): OpportunitySupportReferenceInput[] {
  if (!Array.isArray(values) || values.length < 1) {
    throw new OpportunityValidationError(
      "At least one support reference is required.",
      "OPPORTUNITY_SUPPORT_REQUIRED"
    );
  }
  if (values.length > 50) {
    throw new OpportunityValidationError("At most 50 support references are allowed.");
  }
  const sourceTypes = new Set<OpportunitySupportSourceType>([
    "FACT_REVISION", "EVIDENCE_REVISION", "MARKET_OBSERVATION"
  ]);
  const relations = new Set<OpportunitySupportRelation>([
    "SUPPORTS", "CONTRADICTS", "CONTEXT_ONLY"
  ]);
  const result = values.map((value) => {
    if (!sourceTypes.has(value.sourceType) || !relations.has(value.relation)) {
      throw new OpportunityValidationError("Support sourceType or relation is invalid.");
    }
    assertUuid(value.sourceId, "support.sourceId");
    if (!Number.isInteger(value.sourceVersion) || value.sourceVersion < 1) {
      throw new OpportunityValidationError("support.sourceVersion must be a positive integer.");
    }
    return {
      sourceType: value.sourceType,
      sourceId: value.sourceId,
      sourceVersion: value.sourceVersion,
      relation: value.relation
    };
  }).sort((left, right) => supportSortKey(left).localeCompare(supportSortKey(right)));
  if (requireSupports && !result.some(({ relation }) => relation === "SUPPORTS")) {
    throw new OpportunityValidationError(
      "At least one SUPPORTS reference is required.",
      "OPPORTUNITY_SUPPORT_REQUIRED"
    );
  }
  const keys = result.map(supportSortKey);
  if (new Set(keys).size !== keys.length) {
    throw new OpportunityConflictError(
      "OPPORTUNITY_SUPPORT_DUPLICATE",
      "Duplicate support source, version and relation combinations are not allowed."
    );
  }
  return result;
}

function normalizeCandidateContent(
  input: CreateHumanOpportunityCandidateInput
): NormalizedOpportunityCandidateContent {
  assertUuid(input.marketId, "marketId");
  if (input.segmentId !== undefined && input.segmentId !== null) {
    assertUuid(input.segmentId, "segmentId");
  }
  assertUuid(input.proposedOwnerMemberId, "proposedOwnerMemberId");
  return {
    marketId: input.marketId,
    segmentId: input.segmentId ?? null,
    proposedOwnerMemberId: input.proposedOwnerMemberId,
    title: normalizedText(input.title, "title", 1, 200),
    hypothesisStatement: normalizedText(input.hypothesisStatement, "hypothesisStatement", 20, 5000),
    falsificationCriteria: normalizedText(input.falsificationCriteria, "falsificationCriteria", 20, 4000),
    proposedSupportLinks: normalizeSupportReferences(input.proposedSupportLinks)
  };
}

async function requireActiveMember(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  memberId: string
): Promise<void> {
  const member = await transaction.organizationMember.findFirst({
    where: { id: memberId, organizationId, status: "ACTIVE" },
    select: { id: true }
  });
  if (member === null) {
    throw new OpportunityInvalidReferenceError("An ACTIVE Organization Member was not found.");
  }
}

async function requireActorMember(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext
): Promise<string> {
  if (tenant.actorId === null) {
    throw new OpportunityValidationError("A human organization member is required for this command.");
  }
  const member = await transaction.organizationMember.findFirst({
    where: { organizationId: tenant.organizationId, userId: tenant.actorId, status: "ACTIVE" },
    select: { id: true }
  });
  if (member === null) {
    throw new OpportunityInvalidReferenceError("The actor is not an ACTIVE member of the organization.");
  }
  return member.id;
}

async function validateBasicReferences(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  content: { marketId: string; segmentId: string | null; proposedOwnerMemberId: string }
): Promise<void> {
  const market = await transaction.market.findFirst({
    where: { id: content.marketId, organizationId, status: "ACTIVE" },
    select: { id: true }
  });
  if (market === null) {
    throw new OpportunityInvalidReferenceError("An ACTIVE Market was not found.");
  }
  if (content.segmentId !== null) {
    const segment = await transaction.marketSegment.findFirst({
      where: { id: content.segmentId, organizationId, marketId: content.marketId },
      select: { id: true }
    });
    if (segment === null) {
      throw new OpportunityInvalidReferenceError("The Segment is not part of the selected Market.");
    }
  }
  await requireActiveMember(transaction, organizationId, content.proposedOwnerMemberId);
}

async function validateSupportReference(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  marketId: string,
  value: OpportunitySupportReferenceInput
): Promise<void> {
  if (value.sourceType === "FACT_REVISION") {
    const source = await transaction.factRevision.findFirst({
      where: { id: value.sourceId, organizationId },
      select: { revisionNo: true, status: true }
    });
    if (source === null) throw new OpportunityInvalidReferenceError("Fact Revision was not found.");
    if (source.revisionNo !== value.sourceVersion) throw new OpportunityValidationError("Fact Revision version does not match.", "OPPORTUNITY_SUPPORT_VERSION_MISMATCH");
    if (source.status !== "VERIFIED") throw new OpportunityStateConflictError("OPPORTUNITY_SUPPORT_SOURCE_STALE", "Fact Revision is no longer VERIFIED.");
    return;
  }
  if (value.sourceType === "EVIDENCE_REVISION") {
    const source = await transaction.evidenceRevision.findFirst({
      where: { id: value.sourceId, organizationId },
      select: { revisionNo: true, status: true }
    });
    if (source === null) throw new OpportunityInvalidReferenceError("Evidence Revision was not found.");
    if (source.revisionNo !== value.sourceVersion) throw new OpportunityValidationError("Evidence Revision version does not match.", "OPPORTUNITY_SUPPORT_VERSION_MISMATCH");
    if (source.status !== "VERIFIED") throw new OpportunityStateConflictError("OPPORTUNITY_SUPPORT_SOURCE_STALE", "Evidence Revision is no longer VERIFIED.");
    return;
  }
  const source = await transaction.marketObservation.findFirst({
    where: { id: value.sourceId, organizationId },
    select: { revisionNo: true, status: true, marketId: true }
  });
  if (source === null || source.marketId !== marketId) {
    throw new OpportunityInvalidReferenceError("Market Observation was not found in the selected Market.");
  }
  if (source.revisionNo !== value.sourceVersion) throw new OpportunityValidationError("Market Observation version does not match.", "OPPORTUNITY_SUPPORT_VERSION_MISMATCH");
  if (source.status !== "PUBLISHED") throw new OpportunityStateConflictError("OPPORTUNITY_SUPPORT_SOURCE_STALE", "Market Observation is no longer PUBLISHED.");
}

async function validateSupportReferences(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  marketId: string,
  values: OpportunitySupportReferenceInput[]
): Promise<void> {
  for (const value of values) {
    await validateSupportReference(transaction, organizationId, marketId, value);
  }
}

function supportCreateData(
  organizationId: string,
  hypothesisId: string,
  memberId: string,
  id: string,
  value: OpportunitySupportReferenceInput
): Prisma.OpportunitySupportLinkUncheckedCreateInput {
  return {
    id,
    organizationId,
    hypothesisId,
    sourceType: value.sourceType,
    sourceVersion: value.sourceVersion,
    relation: value.relation,
    createdByMemberId: memberId,
    ...(value.sourceType === "FACT_REVISION"
      ? { factRevisionId: value.sourceId }
      : value.sourceType === "EVIDENCE_REVISION"
        ? { evidenceRevisionId: value.sourceId }
        : { marketObservationId: value.sourceId })
  };
}

function candidateRevisionHash(value: {
  sourceType: string;
  aiOutputCandidateId: string | null;
  marketId: string;
  segmentId: string | null;
  proposedOwnerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  proposedSupportLinks: unknown;
  status: string;
  aggregateVersion: number;
}): string {
  return canonicalJsonHash(value);
}

function isUniqueConstraint(error: unknown): boolean {
  return error instanceof Prisma.PrismaClientKnownRequestError && error.code === "P2002";
}

function mapOpportunityDatabaseError(error: unknown): unknown {
  const message = error instanceof Error ? error.message : String(error);
  if (message.includes("CW004EC_SUPPORT_VERSION_MISMATCH")) {
    return new OpportunityValidationError(
      "Support source version does not match.",
      "OPPORTUNITY_SUPPORT_VERSION_MISMATCH"
    );
  }
  if (message.includes("CW004EC_SUPPORT_SOURCE_STALE")) {
    return new OpportunityStateConflictError(
      "OPPORTUNITY_SUPPORT_SOURCE_STALE",
      "Support source is no longer eligible."
    );
  }
  if (message.includes("CW004EC_SUPPORT_INVALID_REFERENCE")) {
    return new OpportunityInvalidReferenceError(
      "Support source was not found in the active organization and Market."
    );
  }
  return error;
}

export async function createHumanOpportunityCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateHumanOpportunityCandidateInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  const content = normalizeCandidateContent(input);
  const id = randomUUID();
  const request = { sourceType: "HUMAN_PROPOSED" as const, ...content };
  const response: OpportunityCommandResult = {
    id, resourceType: "OPPORTUNITY_CANDIDATE", status: "PROPOSED",
    aggregateVersion: 1, correlationId: tenant.correlationId
  };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "opportunity.candidate.human.create", idempotencyKey,
    request, responseStatus: 201,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: { action: "OPPORTUNITY_CANDIDATE_CREATED", resourceType: "OPPORTUNITY_CANDIDATE", resourceId: id, summary: { sourceType: request.sourceType, status: "PROPOSED", aggregateVersion: 1 } },
    revision: { entityType: "OPPORTUNITY_CANDIDATE", entityId: id, entityVersion: 1, payloadHash: candidateRevisionHash({ ...request, aiOutputCandidateId: null, status: "PROPOSED", aggregateVersion: 1 }), changeSummary: { operation: "CREATE", sourceType: request.sourceType, status: "PROPOSED" } },
    event: { source: EVENT_SOURCE, type: "opportunity.candidate.created.v1", subject: `opportunity-candidate/${id}`, aggregateType: "OPPORTUNITY_CANDIDATE", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { candidateId: id, marketId: content.marketId, sourceType: request.sourceType, status: "PROPOSED", aggregateVersion: 1, domain: DOMAIN } },
    execute: async (transaction) => {
      await validateBasicReferences(transaction, tenant.organizationId, content);
      await validateSupportReferences(transaction, tenant.organizationId, content.marketId, content.proposedSupportLinks);
      await transaction.opportunityCandidate.create({ data: { id, organizationId: tenant.organizationId, sourceType: request.sourceType, ...content, proposedSupportLinks: content.proposedSupportLinks as unknown as Prisma.InputJsonValue } });
      return response;
    }
  });
}

function parseAIPayload(payload: Prisma.JsonValue): CreateHumanOpportunityCandidateInput {
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new OpportunityValidationError("AI Opportunity payload is invalid.", "OPPORTUNITY_AI_PAYLOAD_INVALID");
  }
  const outer = payload as Record<string, unknown>;
  if (Object.keys(outer).length !== 1 || typeof outer.opportunityProposal !== "object" || outer.opportunityProposal === null || Array.isArray(outer.opportunityProposal)) {
    throw new OpportunityValidationError("AI Opportunity payload is invalid.", "OPPORTUNITY_AI_PAYLOAD_INVALID");
  }
  const proposal = outer.opportunityProposal as Record<string, unknown>;
  const allowed = [
    "marketId",
    "segmentId",
    "proposedOwnerMemberId",
    "title",
    "hypothesisStatement",
    "falsificationCriteria",
    "supportReferences"
  ];
  const supportKeys = ["sourceType", "sourceId", "sourceVersion", "relation"];
  if (
    Object.keys(proposal).length !== allowed.length ||
    Object.keys(proposal).some((key) => !allowed.includes(key)) ||
    typeof proposal.marketId !== "string" ||
    (proposal.segmentId !== null && typeof proposal.segmentId !== "string") ||
    typeof proposal.proposedOwnerMemberId !== "string" ||
    typeof proposal.title !== "string" ||
    typeof proposal.hypothesisStatement !== "string" ||
    typeof proposal.falsificationCriteria !== "string" ||
    !Array.isArray(proposal.supportReferences) ||
    proposal.supportReferences.some((support) => {
      if (typeof support !== "object" || support === null || Array.isArray(support)) {
        return true;
      }
      const reference = support as Record<string, unknown>;
      return (
        Object.keys(reference).length !== supportKeys.length ||
        Object.keys(reference).some((key) => !supportKeys.includes(key)) ||
        typeof reference.sourceType !== "string" ||
        typeof reference.sourceId !== "string" ||
        typeof reference.sourceVersion !== "number" ||
        typeof reference.relation !== "string"
      );
    })
  ) {
    throw new OpportunityValidationError("AI Opportunity payload is invalid.", "OPPORTUNITY_AI_PAYLOAD_INVALID");
  }
  return {
    marketId: proposal.marketId,
    segmentId: proposal.segmentId,
    proposedOwnerMemberId: proposal.proposedOwnerMemberId,
    title: proposal.title,
    hypothesisStatement: proposal.hypothesisStatement,
    falsificationCriteria: proposal.falsificationCriteria,
    proposedSupportLinks:
      proposal.supportReferences as OpportunitySupportReferenceInput[]
  };
}

export async function createAIOpportunityCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateAIOpportunityCandidateInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.aiOutputCandidateId, "aiOutputCandidateId");
  const id = randomUUID();
  let revisionHash = "";
  let marketId = "";
  const response: OpportunityCommandResult = { id, resourceType: "OPPORTUNITY_CANDIDATE", status: "PROPOSED", aggregateVersion: 1, correlationId: tenant.correlationId };
  try {
    return await executeIdempotentKernelCommand(prisma, {
      tenant, scope: "opportunity.candidate.ai.create", idempotencyKey,
      request: input, responseStatus: 201,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: { action: "OPPORTUNITY_CANDIDATE_CREATED", resourceType: "OPPORTUNITY_CANDIDATE", resourceId: id, summary: { sourceType: "AI_GENERATED", status: "PROPOSED", aggregateVersion: 1 } },
      revision: () => ({ entityType: "OPPORTUNITY_CANDIDATE", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", sourceType: "AI_GENERATED", status: "PROPOSED" } }),
      event: () => ({ source: EVENT_SOURCE, type: "opportunity.candidate.created.v1", subject: `opportunity-candidate/${id}`, aggregateType: "OPPORTUNITY_CANDIDATE", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { candidateId: id, marketId, sourceType: "AI_GENERATED", status: "PROPOSED", aggregateVersion: 1, domain: DOMAIN } }),
      execute: async (transaction) => {
        const ai = await transaction.aIOutputCandidate.findFirst({ where: { id: input.aiOutputCandidateId, organizationId: tenant.organizationId }, select: { status: true, candidateType: true, payload: true } });
        if (ai === null) throw new OpportunityInvalidReferenceError("AI Output Candidate was not found.");
        if (ai.status !== "ACCEPTED") throw new OpportunityStateConflictError("OPPORTUNITY_AI_OUTPUT_NOT_ACCEPTED", "AI Output Candidate must be ACCEPTED.");
        if (ai.candidateType !== "OPPORTUNITY_PROPOSAL") throw new OpportunityValidationError("AI Output Candidate is not an Opportunity Proposal.", "OPPORTUNITY_AI_PAYLOAD_INVALID");
        const content = normalizeCandidateContent(parseAIPayload(ai.payload));
        marketId = content.marketId;
        await validateBasicReferences(transaction, tenant.organizationId, content);
        await validateSupportReferences(transaction, tenant.organizationId, content.marketId, content.proposedSupportLinks);
        revisionHash = candidateRevisionHash({ sourceType: "AI_GENERATED", aiOutputCandidateId: input.aiOutputCandidateId, ...content, status: "PROPOSED", aggregateVersion: 1 });
        await transaction.opportunityCandidate.create({ data: { id, organizationId: tenant.organizationId, sourceType: "AI_GENERATED", aiOutputCandidateId: input.aiOutputCandidateId, ...content, proposedSupportLinks: content.proposedSupportLinks as unknown as Prisma.InputJsonValue } });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) throw new OpportunityConflictError("OPPORTUNITY_AI_OUTPUT_ALREADY_USED", "AI Output Candidate was already used by another Opportunity Candidate.");
    throw error;
  }
}

function candidateSupportReferences(value: Prisma.JsonValue): OpportunitySupportReferenceInput[] {
  if (!Array.isArray(value)) {
    throw new OpportunityValidationError("Candidate support references are invalid.");
  }
  return normalizeSupportReferences(value as unknown as OpportunitySupportReferenceInput[]);
}

async function loadSupportSnapshot(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  hypothesisId: string,
  hypothesisVersion: number,
  hypothesisStatus: string
): Promise<{ snapshot: Prisma.InputJsonObject; hash: string }> {
  const links = await transaction.opportunitySupportLink.findMany({
    where: { organizationId, hypothesisId },
    include: {
      factRevision: { select: { status: true } },
      evidenceRevision: { select: { status: true } },
      marketObservation: { select: { status: true } }
    },
    orderBy: [{ createdAt: "asc" }, { id: "asc" }]
  });
  const supportLinks = links.map((link) => ({
    supportLinkId: link.id,
    sourceType: link.sourceType,
    sourceId: link.factRevisionId ?? link.evidenceRevisionId ?? link.marketObservationId ?? "",
    sourceVersion: link.sourceVersion,
    sourceStatus: link.factRevision?.status ?? link.evidenceRevision?.status ?? link.marketObservation?.status ?? "UNKNOWN",
    relation: link.relation
  })).sort((left, right) => `${left.sourceType}:${left.sourceId}:${left.relation}`.localeCompare(`${right.sourceType}:${right.sourceId}:${right.relation}`));
  const snapshot: Prisma.InputJsonObject = {
    hypothesisId,
    hypothesisVersion,
    hypothesisStatus,
    supportLinks
  };
  return { snapshot, hash: canonicalJsonHash(snapshot) };
}

function hypothesisRevisionHash(input: {
  candidateId: string;
  marketId: string;
  segmentId: string | null;
  ownerMemberId: string;
  title: string;
  hypothesisStatement: string;
  falsificationCriteria: string;
  supportSnapshotHash: string;
  status: string;
  aggregateVersion: number;
  activationReason: string | null;
  conclusionReason: string | null;
  retirementReason: string | null;
}): string {
  return canonicalJsonHash(input);
}

async function transitionCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: VersionedOpportunityInput | ReasonedOpportunityInput,
  target: "PENDING_REVIEW" | "REJECTED" | "EXPIRED",
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.id, "candidateId");
  assertExpectedVersionInput(input.expectedVersion);
  const reason = "reason" in input
    ? normalizedText(input.reason, "reason", 1, 2000)
    : null;
  const allowedPrevious = target === "PENDING_REVIEW"
    ? ["PROPOSED"]
    : target === "REJECTED"
      ? ["PENDING_REVIEW"]
      : ["PROPOSED", "PENDING_REVIEW"];
  const scope = target === "PENDING_REVIEW"
    ? "opportunity.candidate.submit"
    : target === "REJECTED"
      ? "opportunity.candidate.reject"
      : "opportunity.candidate.expire";
  let previousStatus = "";
  let revisionHash = "";
  let marketId = "";
  let sourceType = "";
  const response: OpportunityCommandResult = {
    id: input.id, resourceType: "OPPORTUNITY_CANDIDATE", status: target,
    aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId
  };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope, idempotencyKey,
    request: { id: input.id, expectedVersion: input.expectedVersion, ...(reason === null ? {} : { reason }) },
    responseStatus: 200,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: () => ({ action: "OPPORTUNITY_CANDIDATE_STATUS_CHANGED", resourceType: "OPPORTUNITY_CANDIDATE", resourceId: input.id, summary: { previousStatus, status: target, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "OPPORTUNITY_CANDIDATE", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: target } }),
    event: () => ({ source: EVENT_SOURCE, type: "opportunity.candidate.status.changed.v1", subject: `opportunity-candidate/${input.id}`, aggregateType: "OPPORTUNITY_CANDIDATE", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { candidateId: input.id, marketId, sourceType, status: target, aggregateVersion: response.aggregateVersion, domain: DOMAIN } }),
    execute: async (transaction) => {
      const candidate = await transaction.opportunityCandidate.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
      if (candidate === null) throw new OpportunityNotFoundError("Opportunity Candidate");
      previousStatus = candidate.status;
      marketId = candidate.marketId;
      sourceType = candidate.sourceType;
      if (!allowedPrevious.includes(candidate.status)) {
        throw new OpportunityStateConflictError(
          target === "PENDING_REVIEW" ? "OPPORTUNITY_CANDIDATE_NOT_PROPOSED" : "OPPORTUNITY_CANDIDATE_NOT_PENDING_REVIEW",
          `Candidate cannot transition from ${candidate.status} to ${target}.`
        );
      }
      await validateBasicReferences(transaction, tenant.organizationId, {
        marketId: candidate.marketId,
        segmentId: candidate.segmentId,
        proposedOwnerMemberId: candidate.proposedOwnerMemberId
      });
      let reviewerMemberId: string | null = null;
      if (target === "REJECTED") reviewerMemberId = await requireActorMember(transaction, tenant);
      const updated = await transaction.opportunityCandidate.updateMany({
        where: { id: input.id, organizationId: tenant.organizationId, status: { in: allowedPrevious as OpportunityCandidateStatus[] }, rowVersion: input.expectedVersion },
        data: {
          status: target,
          rowVersion: { increment: 1 },
          ...(reason === null ? {} : { reviewReason: reason }),
          ...(reviewerMemberId === null ? {} : { reviewedByMemberId: reviewerMemberId, reviewedAt: new Date() })
        }
      });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      revisionHash = candidateRevisionHash({
        sourceType: candidate.sourceType,
        aiOutputCandidateId: candidate.aiOutputCandidateId,
        marketId: candidate.marketId,
        segmentId: candidate.segmentId,
        proposedOwnerMemberId: candidate.proposedOwnerMemberId,
        title: candidate.title,
        hypothesisStatement: candidate.hypothesisStatement,
        falsificationCriteria: candidate.falsificationCriteria,
        proposedSupportLinks: candidate.proposedSupportLinks,
        status: target,
        aggregateVersion: response.aggregateVersion
      });
      return response;
    }
  });
}

export function submitOpportunityCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: VersionedOpportunityInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  return transitionCandidate(prisma, tenant, idempotencyKey, input, "PENDING_REVIEW", options);
}

export function rejectOpportunityCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: ReasonedOpportunityInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  return transitionCandidate(prisma, tenant, idempotencyKey, input, "REJECTED", options);
}

export function expireOpportunityCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: ReasonedOpportunityInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  return transitionCandidate(prisma, tenant, idempotencyKey, input, "EXPIRED", options);
}

export async function acceptOpportunityCandidate(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: ReasonedOpportunityInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.id, "candidateId");
  assertExpectedVersionInput(input.expectedVersion);
  const reason = normalizedText(input.reason, "reason", 1, 2000);
  const hypothesisId = randomUUID();
  let candidateHash = "";
  let hypothesisHash = "";
  let candidateSourceType = "";
  let marketId = "";
  const supportEvents: Array<{ id: string; value: OpportunitySupportReferenceInput }> = [];
  const response: OpportunityCommandResult = {
    id: input.id, hypothesisId, resourceType: "OPPORTUNITY_CANDIDATE",
    status: "ACCEPTED", aggregateVersion: input.expectedVersion + 1,
    correlationId: tenant.correlationId
  };
  try {
    return await executeIdempotentKernelCommand(prisma, {
      tenant, scope: "opportunity.candidate.accept", idempotencyKey,
      request: { id: input.id, expectedVersion: input.expectedVersion, reason },
      responseStatus: 200,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: () => [
      { action: "OPPORTUNITY_CANDIDATE_STATUS_CHANGED", resourceType: "OPPORTUNITY_CANDIDATE", resourceId: input.id, summary: { previousStatus: "PENDING_REVIEW", status: "ACCEPTED", aggregateVersion: response.aggregateVersion } },
      { action: "OPPORTUNITY_HYPOTHESIS_CREATED", resourceType: "OPPORTUNITY_HYPOTHESIS", resourceId: hypothesisId, summary: { status: "DRAFT", aggregateVersion: 1 } }
      ],
      revision: () => [
      { entityType: "OPPORTUNITY_CANDIDATE", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: candidateHash, changeSummary: { previousStatus: "PENDING_REVIEW", status: "ACCEPTED" } },
      { entityType: "OPPORTUNITY_HYPOTHESIS", entityId: hypothesisId, entityVersion: 1, payloadHash: hypothesisHash, changeSummary: { operation: "CREATE", status: "DRAFT" } }
      ],
      event: () => [
      { source: EVENT_SOURCE, type: "opportunity.candidate.status.changed.v1", subject: `opportunity-candidate/${input.id}`, aggregateType: "OPPORTUNITY_CANDIDATE", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { candidateId: input.id, marketId, sourceType: candidateSourceType, status: "ACCEPTED", aggregateVersion: response.aggregateVersion, domain: DOMAIN } },
      { source: EVENT_SOURCE, type: "opportunity.hypothesis.created.v1", subject: `opportunity-hypothesis/${hypothesisId}`, aggregateType: "OPPORTUNITY_HYPOTHESIS", aggregateId: hypothesisId, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { hypothesisId, candidateId: input.id, marketId, status: "DRAFT", aggregateVersion: 1, domain: DOMAIN } },
      ...supportEvents.map(({ id, value }) => ({ source: EVENT_SOURCE, type: "opportunity.support.added.v1", subject: `opportunity-support/${id}`, aggregateType: "OPPORTUNITY_HYPOTHESIS", aggregateId: hypothesisId, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { supportLinkId: id, hypothesisId, sourceType: value.sourceType, sourceId: value.sourceId, sourceVersion: value.sourceVersion, relation: value.relation, aggregateVersion: 1, domain: DOMAIN } }))
      ],
      execute: async (transaction) => {
      const candidate = await transaction.opportunityCandidate.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
      if (candidate === null) throw new OpportunityNotFoundError("Opportunity Candidate");
      if (candidate.status !== "PENDING_REVIEW") throw new OpportunityStateConflictError("OPPORTUNITY_CANDIDATE_NOT_PENDING_REVIEW", "Candidate must be PENDING_REVIEW before acceptance.");
      const reviewerMemberId = await requireActorMember(transaction, tenant);
      await validateBasicReferences(transaction, tenant.organizationId, { marketId: candidate.marketId, segmentId: candidate.segmentId, proposedOwnerMemberId: candidate.proposedOwnerMemberId });
      const supports = candidateSupportReferences(candidate.proposedSupportLinks);
      await validateSupportReferences(transaction, tenant.organizationId, candidate.marketId, supports);
      const updated = await transaction.opportunityCandidate.updateMany({
        where: { id: input.id, organizationId: tenant.organizationId, status: "PENDING_REVIEW", rowVersion: input.expectedVersion },
        data: { status: "ACCEPTED", reviewReason: reason, reviewedByMemberId: reviewerMemberId, reviewedAt: new Date(), rowVersion: { increment: 1 } }
      });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      await transaction.opportunityHypothesis.create({ data: { id: hypothesisId, organizationId: tenant.organizationId, candidateId: candidate.id, marketId: candidate.marketId, segmentId: candidate.segmentId, ownerMemberId: candidate.proposedOwnerMemberId, title: candidate.title, hypothesisStatement: candidate.hypothesisStatement, falsificationCriteria: candidate.falsificationCriteria } });
      for (const value of supports) {
        const id = randomUUID();
        await transaction.opportunitySupportLink.create({ data: supportCreateData(tenant.organizationId, hypothesisId, reviewerMemberId, id, value) });
        supportEvents.push({ id, value });
      }
      const supportSnapshot = await loadSupportSnapshot(transaction, tenant.organizationId, hypothesisId, 1, "DRAFT");
      marketId = candidate.marketId;
      candidateSourceType = candidate.sourceType;
      candidateHash = candidateRevisionHash({ sourceType: candidate.sourceType, aiOutputCandidateId: candidate.aiOutputCandidateId, marketId: candidate.marketId, segmentId: candidate.segmentId, proposedOwnerMemberId: candidate.proposedOwnerMemberId, title: candidate.title, hypothesisStatement: candidate.hypothesisStatement, falsificationCriteria: candidate.falsificationCriteria, proposedSupportLinks: supports, status: "ACCEPTED", aggregateVersion: response.aggregateVersion });
      hypothesisHash = hypothesisRevisionHash({ candidateId: candidate.id, marketId: candidate.marketId, segmentId: candidate.segmentId, ownerMemberId: candidate.proposedOwnerMemberId, title: candidate.title, hypothesisStatement: candidate.hypothesisStatement, falsificationCriteria: candidate.falsificationCriteria, supportSnapshotHash: supportSnapshot.hash, status: "DRAFT", aggregateVersion: 1, activationReason: null, conclusionReason: null, retirementReason: null });
        return response;
      }
    });
  } catch (error) {
    throw mapOpportunityDatabaseError(error);
  }
}

export async function addOpportunitySupportLink(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: AddOpportunitySupportLinkInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.id, "hypothesisId");
  assertExpectedVersionInput(input.expectedVersion);
  const support = normalizeSupportReferences([input.support], false)[0];
  if (support === undefined) throw new OpportunityValidationError("Support is required.");
  const id = randomUUID();
  let hypothesisHash = "";
  const response: OpportunityCommandResult = { id, hypothesisId: input.id, resourceType: "OPPORTUNITY_SUPPORT_LINK", status: "CREATED", aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  try {
    return await executeIdempotentKernelCommand(prisma, {
      tenant, scope: "opportunity.support.add", idempotencyKey,
      request: { id: input.id, expectedVersion: input.expectedVersion, support }, responseStatus: 201,
      ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
      audit: { action: "OPPORTUNITY_SUPPORT_ADDED", resourceType: "OPPORTUNITY_HYPOTHESIS", resourceId: input.id, summary: { sourceType: support.sourceType, relation: support.relation, aggregateVersion: response.aggregateVersion } },
      revision: () => ({ entityType: "OPPORTUNITY_HYPOTHESIS", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: hypothesisHash, changeSummary: { operation: "SUPPORT_ADDED", status: "UNCHANGED" } }),
      event: { source: EVENT_SOURCE, type: "opportunity.support.added.v1", subject: `opportunity-support/${id}`, aggregateType: "OPPORTUNITY_HYPOTHESIS", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { supportLinkId: id, hypothesisId: input.id, sourceType: support.sourceType, sourceId: support.sourceId, sourceVersion: support.sourceVersion, relation: support.relation, aggregateVersion: response.aggregateVersion, domain: DOMAIN } },
      execute: async (transaction) => {
        await transaction.$queryRaw`SELECT id FROM opportunity_hypothesis WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${input.id}::uuid FOR UPDATE`;
        const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
        if (hypothesis === null) throw new OpportunityNotFoundError("Opportunity Hypothesis");
        if (!["DRAFT", "READY_FOR_ASSESSMENT", "ACTIVE"].includes(hypothesis.status)) throw new OpportunityStateConflictError("OPPORTUNITY_CANDIDATE_NOT_PROMOTABLE", "Support can only be added to a mutable Hypothesis state.");
        if (hypothesis.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
        const actorMemberId = await requireActorMember(transaction, tenant);
        await validateSupportReference(transaction, tenant.organizationId, hypothesis.marketId, support);
        await transaction.opportunitySupportLink.create({ data: supportCreateData(tenant.organizationId, input.id, actorMemberId, id, support) });
        const updated = await transaction.opportunityHypothesis.updateMany({ where: { id: input.id, organizationId: tenant.organizationId, rowVersion: input.expectedVersion, status: hypothesis.status }, data: { rowVersion: { increment: 1 } } });
        if (updated.count !== 1) throw new OptimisticConcurrencyError();
        const snapshot = await loadSupportSnapshot(transaction, tenant.organizationId, input.id, response.aggregateVersion, hypothesis.status);
        hypothesisHash = hypothesisRevisionHash({ candidateId: hypothesis.candidateId, marketId: hypothesis.marketId, segmentId: hypothesis.segmentId, ownerMemberId: hypothesis.ownerMemberId, title: hypothesis.title, hypothesisStatement: hypothesis.hypothesisStatement, falsificationCriteria: hypothesis.falsificationCriteria, supportSnapshotHash: snapshot.hash, status: hypothesis.status, aggregateVersion: response.aggregateVersion, activationReason: hypothesis.activationReason, conclusionReason: hypothesis.conclusionReason, retirementReason: hypothesis.retirementReason });
        return response;
      }
    });
  } catch (error) {
    if (isUniqueConstraint(error)) throw new OpportunityConflictError("OPPORTUNITY_SUPPORT_DUPLICATE", "This support relation already exists.");
    throw mapOpportunityDatabaseError(error);
  }
}

export async function createOpportunityAssessment(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateOpportunityAssessmentInput,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  assertUuid(input.id, "hypothesisId");
  assertExpectedVersionInput(input.expectedVersion);
  assertIntegerScore(input.potentialScore, "potentialScore");
  assertIntegerScore(input.evidenceConfidenceScore, "evidenceConfidenceScore");
  assertIntegerScore(input.executionRiskScore, "executionRiskScore");
  const summary = normalizedText(input.summary, "summary", 1, 4000);
  const id = randomUUID();
  let assessmentNo = 0;
  let revisionHash = "";
  const response: OpportunityCommandResult = { id, hypothesisId: input.id, resourceType: "OPPORTUNITY_ASSESSMENT", status: "CREATED", aggregateVersion: 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope: "opportunity.assessment.create", idempotencyKey,
    request: { ...input, summary }, responseStatus: 201,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: () => ({ action: "OPPORTUNITY_ASSESSMENT_CREATED", resourceType: "OPPORTUNITY_ASSESSMENT", resourceId: id, summary: { hypothesisId: input.id, assessmentNo, hypothesisVersion: input.expectedVersion } }),
    revision: () => ({ entityType: "OPPORTUNITY_ASSESSMENT", entityId: id, entityVersion: 1, payloadHash: revisionHash, changeSummary: { operation: "CREATE", assessmentNo, hypothesisVersion: input.expectedVersion } }),
    event: () => ({ source: EVENT_SOURCE, type: "opportunity.assessment.created.v1", subject: `opportunity-assessment/${id}`, aggregateType: "OPPORTUNITY_ASSESSMENT", aggregateId: id, aggregateVersion: 1, classification: "CONFIDENTIAL", payload: { assessmentId: id, hypothesisId: input.id, assessmentNo, hypothesisVersion: input.expectedVersion, aggregateVersion: 1, domain: DOMAIN } }),
    execute: async (transaction) => {
      await transaction.$queryRaw`SELECT id FROM opportunity_hypothesis WHERE organization_id = ${tenant.organizationId}::uuid AND id = ${input.id}::uuid FOR UPDATE`;
      const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
      if (hypothesis === null) throw new OpportunityNotFoundError("Opportunity Hypothesis");
      if (hypothesis.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      if (!["READY_FOR_ASSESSMENT", "ACTIVE"].includes(hypothesis.status)) throw new OpportunityStateConflictError("OPPORTUNITY_HYPOTHESIS_NOT_READY", "Assessment requires a READY_FOR_ASSESSMENT or ACTIVE Hypothesis.");
      const assessedByMemberId = await requireActorMember(transaction, tenant);
      const snapshot = await loadSupportSnapshot(transaction, tenant.organizationId, input.id, hypothesis.rowVersion, hypothesis.status);
      const aggregate = await transaction.opportunityAssessment.aggregate({ where: { organizationId: tenant.organizationId, hypothesisId: input.id }, _max: { assessmentNo: true } });
      assessmentNo = (aggregate._max.assessmentNo ?? 0) + 1;
      const data = {
        id, organizationId: tenant.organizationId, hypothesisId: input.id,
        assessmentNo, hypothesisVersion: hypothesis.rowVersion,
        supportSnapshot: snapshot.snapshot, supportSnapshotHash: snapshot.hash,
        potentialScore: input.potentialScore,
        evidenceConfidenceScore: input.evidenceConfidenceScore,
        executionRiskScore: input.executionRiskScore,
        complianceBlocked: input.complianceBlocked,
        commercialThresholdMet: input.commercialThresholdMet,
        summary, assessedByMemberId
      };
      await transaction.opportunityAssessment.create({ data });
      revisionHash = canonicalJsonHash(data);
      response.assessmentNo = assessmentNo;
      return response;
    }
  });
}

async function validateCurrentAssessment(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  hypothesis: OpportunityHypothesis,
  assessmentId: string
): Promise<OpportunityAssessment> {
  const assessment = await transaction.opportunityAssessment.findFirst({ where: { id: assessmentId, organizationId, hypothesisId: hypothesis.id } });
  if (assessment === null) throw new OpportunityStateConflictError("OPPORTUNITY_ASSESSMENT_REQUIRED", "A matching Assessment is required.");
  const snapshot = await loadSupportSnapshot(transaction, organizationId, hypothesis.id, hypothesis.rowVersion, hypothesis.status);
  if (assessment.hypothesisVersion !== hypothesis.rowVersion || assessment.supportSnapshotHash !== snapshot.hash) {
    throw new OpportunityStateConflictError("OPPORTUNITY_ASSESSMENT_STALE", "Assessment does not match the current Hypothesis and support set.");
  }
  return assessment;
}

type HypothesisTransitionRequest =
  | { kind: "READY"; input: VersionedOpportunityInput }
  | { kind: "ACTIVATE"; input: AssessmentDecisionInput }
  | { kind: "CONCLUDE"; input: ConcludeOpportunityHypothesisInput }
  | { kind: "RETIRE"; input: ReasonedOpportunityInput };

async function transitionHypothesis(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  command: HypothesisTransitionRequest,
  options: OpportunityCommandOptions = {}
): Promise<OpportunityCommandResult> {
  assertIdempotencyKey(idempotencyKey);
  let request: HypothesisTransitionRequest;
  switch (command.kind) {
    case "READY":
      request = command;
      break;
    case "ACTIVATE":
      request = { kind: "ACTIVATE", input: { ...command.input, reason: normalizedText(command.input.reason, "reason", 1, 2000) } };
      break;
    case "CONCLUDE":
      request = { kind: "CONCLUDE", input: { ...command.input, reason: normalizedText(command.input.reason, "reason", 1, 2000) } };
      break;
    case "RETIRE":
      request = { kind: "RETIRE", input: { ...command.input, reason: normalizedText(command.input.reason, "reason", 1, 2000) } };
      break;
  }
  const input = request.input;
  assertUuid(input.id, "hypothesisId");
  assertExpectedVersionInput(input.expectedVersion);
  if ("assessmentId" in input) assertUuid(input.assessmentId, "assessmentId");
  const targetStatus: OpportunityHypothesisStatus = request.kind === "READY"
    ? "READY_FOR_ASSESSMENT"
    : request.kind === "ACTIVATE"
      ? "ACTIVE"
      : request.kind === "CONCLUDE"
        ? request.input.outcome
        : "RETIRED";
  const scope = `opportunity.hypothesis.${request.kind.toLowerCase()}`;
  let previousStatus = "";
  let marketId = "";
  let candidateId = "";
  let revisionHash = "";
  const response: OpportunityCommandResult = { id: input.id, resourceType: "OPPORTUNITY_HYPOTHESIS", status: targetStatus, aggregateVersion: input.expectedVersion + 1, correlationId: tenant.correlationId };
  return executeIdempotentKernelCommand(prisma, {
    tenant, scope, idempotencyKey, request, responseStatus: 200,
    ...(options.causationId === undefined ? {} : { causationId: options.causationId }),
    audit: () => ({ action: "OPPORTUNITY_HYPOTHESIS_STATUS_CHANGED", resourceType: "OPPORTUNITY_HYPOTHESIS", resourceId: input.id, summary: { previousStatus, status: targetStatus, aggregateVersion: response.aggregateVersion } }),
    revision: () => ({ entityType: "OPPORTUNITY_HYPOTHESIS", entityId: input.id, entityVersion: response.aggregateVersion, payloadHash: revisionHash, changeSummary: { previousStatus, status: targetStatus } }),
    event: () => ({ source: EVENT_SOURCE, type: "opportunity.hypothesis.status.changed.v1", subject: `opportunity-hypothesis/${input.id}`, aggregateType: "OPPORTUNITY_HYPOTHESIS", aggregateId: input.id, aggregateVersion: response.aggregateVersion, classification: "CONFIDENTIAL", payload: { hypothesisId: input.id, candidateId, marketId, status: targetStatus, aggregateVersion: response.aggregateVersion, domain: DOMAIN } }),
    execute: async (transaction) => {
      const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: input.id, organizationId: tenant.organizationId } });
      if (hypothesis === null) throw new OpportunityNotFoundError("Opportunity Hypothesis");
      if (hypothesis.rowVersion !== input.expectedVersion) throw new OptimisticConcurrencyError();
      await requireActorMember(transaction, tenant);
      const supportsCount = await transaction.opportunitySupportLink.count({ where: { organizationId: tenant.organizationId, hypothesisId: input.id, relation: "SUPPORTS" } });
      if (supportsCount < 1) throw new OpportunityValidationError("At least one SUPPORTS link is required.", "OPPORTUNITY_SUPPORT_REQUIRED");
      if (request.kind === "READY" && hypothesis.status !== "DRAFT") throw new OpportunityStateConflictError("OPPORTUNITY_HYPOTHESIS_NOT_DRAFT", "Hypothesis must be DRAFT.");
      if (request.kind === "ACTIVATE") {
        if (hypothesis.status !== "READY_FOR_ASSESSMENT") throw new OpportunityStateConflictError("OPPORTUNITY_HYPOTHESIS_NOT_READY", "Hypothesis must be READY_FOR_ASSESSMENT.");
        const assessment = await validateCurrentAssessment(transaction, tenant.organizationId, hypothesis, request.input.assessmentId);
        if (assessment.complianceBlocked) throw new OpportunityStateConflictError("OPPORTUNITY_COMPLIANCE_BLOCKED", "Compliance blocks activation.");
        if (!assessment.commercialThresholdMet) throw new OpportunityStateConflictError("OPPORTUNITY_COMMERCIAL_THRESHOLD_NOT_MET", "Commercial threshold is not met.");
      }
      if (request.kind === "CONCLUDE") {
        if (hypothesis.status !== "ACTIVE") throw new OpportunityStateConflictError("OPPORTUNITY_HYPOTHESIS_NOT_ACTIVE", "Hypothesis must be ACTIVE.");
        await validateCurrentAssessment(transaction, tenant.organizationId, hypothesis, request.input.assessmentId);
      }
      if (request.kind === "RETIRE" && hypothesis.status === "RETIRED") throw new OpportunityStateConflictError("OPPORTUNITY_HYPOTHESIS_NOT_ACTIVE", "Hypothesis is already RETIRED.");
      previousStatus = hypothesis.status;
      marketId = hypothesis.marketId;
      candidateId = hypothesis.candidateId;
      const now = new Date();
      const updated = await transaction.opportunityHypothesis.updateMany({
        where: { id: input.id, organizationId: tenant.organizationId, status: hypothesis.status, rowVersion: input.expectedVersion },
        data: {
          status: targetStatus, rowVersion: { increment: 1 },
          ...(request.kind === "ACTIVATE" ? { activatedAt: now, activationReason: request.input.reason } : {}),
          ...(request.kind === "CONCLUDE" ? { concludedAt: now, conclusionReason: request.input.reason } : {}),
          ...(request.kind === "RETIRE" ? { retiredAt: now, retirementReason: request.input.reason } : {})
        }
      });
      if (updated.count !== 1) throw new OptimisticConcurrencyError();
      const snapshot = await loadSupportSnapshot(transaction, tenant.organizationId, input.id, response.aggregateVersion, targetStatus);
      revisionHash = hypothesisRevisionHash({
        candidateId: hypothesis.candidateId,
        marketId: hypothesis.marketId,
        segmentId: hypothesis.segmentId,
        ownerMemberId: hypothesis.ownerMemberId,
        title: hypothesis.title,
        hypothesisStatement: hypothesis.hypothesisStatement,
        falsificationCriteria: hypothesis.falsificationCriteria,
        supportSnapshotHash: snapshot.hash,
        status: targetStatus,
        aggregateVersion: response.aggregateVersion,
        activationReason: request.kind === "ACTIVATE" ? request.input.reason : hypothesis.activationReason,
        conclusionReason: request.kind === "CONCLUDE" ? request.input.reason : hypothesis.conclusionReason,
        retirementReason: request.kind === "RETIRE" ? request.input.reason : hypothesis.retirementReason
      });
      return response;
    }
  });
}

export function markOpportunityHypothesisReady(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: VersionedOpportunityInput, options: OpportunityCommandOptions = {}): Promise<OpportunityCommandResult> {
  return transitionHypothesis(prisma, tenant, idempotencyKey, { kind: "READY", input }, options);
}
export function activateOpportunityHypothesis(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: AssessmentDecisionInput, options: OpportunityCommandOptions = {}): Promise<OpportunityCommandResult> {
  return transitionHypothesis(prisma, tenant, idempotencyKey, { kind: "ACTIVATE", input }, options);
}
export function concludeOpportunityHypothesis(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: ConcludeOpportunityHypothesisInput, options: OpportunityCommandOptions = {}): Promise<OpportunityCommandResult> {
  return transitionHypothesis(prisma, tenant, idempotencyKey, { kind: "CONCLUDE", input }, options);
}
export function retireOpportunityHypothesis(prisma: PrismaClient, tenant: TenantContext, idempotencyKey: string, input: ReasonedOpportunityInput, options: OpportunityCommandOptions = {}): Promise<OpportunityCommandResult> {
  return transitionHypothesis(prisma, tenant, idempotencyKey, { kind: "RETIRE", input }, options);
}

type CursorValue = { createdAt: string; id: string };

function pageLimit(value: number | undefined): number {
  const limit = value ?? 50;
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new OpportunityValidationError("limit must be an integer from 1 to 100.");
  }
  return limit;
}

function encodeCursor(value: { createdAt: Date; id: string }): string {
  return Buffer.from(JSON.stringify({ createdAt: value.createdAt.toISOString(), id: value.id }), "utf8").toString("base64url");
}

function decodeCursor(value: string | undefined): CursorValue | null {
  if (value === undefined) return null;
  try {
    const decoded = JSON.parse(Buffer.from(value, "base64url").toString("utf8")) as Partial<CursorValue>;
    if (typeof decoded.createdAt !== "string" || Number.isNaN(Date.parse(decoded.createdAt)) || typeof decoded.id !== "string" || !UUID_PATTERN.test(decoded.id)) throw new Error("invalid");
    return { createdAt: decoded.createdAt, id: decoded.id };
  } catch {
    throw new OpportunityValidationError("cursor is invalid.");
  }
}

function cursorWhere(cursor: CursorValue | null): {
  OR?: Array<
    | { createdAt: { gt: Date } }
    | { createdAt: Date; id: { gt: string } }
  >;
} {
  return cursor === null ? {} : {
    OR: [
      { createdAt: { gt: new Date(cursor.createdAt) } },
      { createdAt: new Date(cursor.createdAt), id: { gt: cursor.id } }
    ]
  };
}

export async function listOpportunityCandidates(
  prisma: PrismaClient,
  tenant: TenantContext,
  page: OpportunityCursorPageInput = {}
): Promise<OpportunityCursorPage<OpportunityCandidate>> {
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const rows = await transaction.opportunityCandidate.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function getOpportunityCandidate(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<OpportunityCandidate> {
  assertUuid(id, "candidateId");
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const row = await transaction.opportunityCandidate.findFirst({ where: { id, organizationId: tenant.organizationId } });
    if (row === null) throw new OpportunityNotFoundError("Opportunity Candidate");
    return row;
  });
}

export async function listOpportunityHypotheses(
  prisma: PrismaClient,
  tenant: TenantContext,
  page: OpportunityCursorPageInput = {}
): Promise<OpportunityCursorPage<OpportunityHypothesis>> {
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const rows = await transaction.opportunityHypothesis.findMany({ where: { organizationId: tenant.organizationId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function getOpportunityHypothesis(prisma: PrismaClient, tenant: TenantContext, id: string): Promise<OpportunityHypothesis> {
  assertUuid(id, "hypothesisId");
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const row = await transaction.opportunityHypothesis.findFirst({ where: { id, organizationId: tenant.organizationId } });
    if (row === null) throw new OpportunityNotFoundError("Opportunity Hypothesis");
    return row;
  });
}

export async function listOpportunitySupportLinks(
  prisma: PrismaClient,
  tenant: TenantContext,
  hypothesisId: string,
  page: OpportunityCursorPageInput = {}
): Promise<OpportunityCursorPage<OpportunitySupportLink>> {
  assertUuid(hypothesisId, "hypothesisId");
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: hypothesisId, organizationId: tenant.organizationId }, select: { id: true } });
    if (hypothesis === null) throw new OpportunityNotFoundError("Opportunity Hypothesis");
    const rows = await transaction.opportunitySupportLink.findMany({ where: { organizationId: tenant.organizationId, hypothesisId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export async function listOpportunityAssessments(
  prisma: PrismaClient,
  tenant: TenantContext,
  hypothesisId: string,
  page: OpportunityCursorPageInput = {}
): Promise<OpportunityCursorPage<OpportunityAssessment>> {
  assertUuid(hypothesisId, "hypothesisId");
  const limit = pageLimit(page.limit);
  const cursor = decodeCursor(page.cursor);
  return withTenantTransaction(prisma, tenant, async (transaction) => {
    const hypothesis = await transaction.opportunityHypothesis.findFirst({ where: { id: hypothesisId, organizationId: tenant.organizationId }, select: { id: true } });
    if (hypothesis === null) throw new OpportunityNotFoundError("Opportunity Hypothesis");
    const rows = await transaction.opportunityAssessment.findMany({ where: { organizationId: tenant.organizationId, hypothesisId, ...cursorWhere(cursor) }, orderBy: [{ createdAt: "asc" }, { id: "asc" }], take: limit + 1 });
    const hasNext = rows.length > limit;
    const items = hasNext ? rows.slice(0, limit) : rows;
    const last = items.at(-1);
    return { items, nextCursor: hasNext && last !== undefined ? encodeCursor(last) : null };
  });
}

export function isOpportunitySha256(value: string): boolean {
  return HASH_PATTERN.test(value);
}
