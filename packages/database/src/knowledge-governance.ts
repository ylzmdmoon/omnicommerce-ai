import { randomUUID } from "node:crypto";

import type {
  CreateEvidenceDocumentLinkInput,
  CreateEvidenceInput,
  CreateEvidenceRevisionInput,
  CreateFactEvidenceLinkInput,
  CreateFactInput,
  CreateFactRevisionInput,
  CreateReviewDecisionInput,
  CreateStewardshipAssignmentInput,
  FactTypedValue,
  KnowledgeCommandResponse,
  ResolveDataQualityIssueInput,
  ResolveFactConflictInput,
  TenantContext,
  VerifyRevisionInput
} from "@omnicommerce/contracts";
import {
  Prisma,
  type AttributeDefinition,
  type AttributeValueType,
  type DataQualityIssue,
  type PrismaClient,
  type ReviewTask
} from "@prisma/client";

import {
  assertExpectedAggregateVersion,
  canonicalJsonHash,
  IdempotencyConflictError,
  OptimisticConcurrencyError
} from "./platform-kernel.js";
import {
  executeIdempotentKernelCommand,
  findIdempotentKernelResult
} from "./platform-command.js";
import { enqueueBackgroundJob } from "./platform-jobs.js";
import { withTenantTransaction } from "./tenant-transaction.js";

const CODE_PATTERN = /^[A-Z][A-Z0-9._-]{0,63}$/u;
const ACTIVE_ISSUE_STATUSES = ["OPEN", "ACKNOWLEDGED"] as const;

export class KnowledgeValidationError extends Error {
  constructor(
    message: string,
    readonly code = "VALIDATION_FAILED"
  ) {
    super(message);
    this.name = "KnowledgeValidationError";
  }
}

export class KnowledgeInvalidReferenceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "KnowledgeInvalidReferenceError";
  }
}

export class KnowledgeNotFoundError extends Error {
  constructor(resource: string) {
    super(`${resource} was not found in the active organization.`);
    this.name = "KnowledgeNotFoundError";
  }
}

export class KnowledgeStateConflictError extends Error {
  constructor(
    message: string,
    readonly code = "RESOURCE_STATE_CONFLICT"
  ) {
    super(message);
    this.name = "KnowledgeStateConflictError";
  }
}

export class FactConflictError extends KnowledgeStateConflictError {
  constructor(readonly factRecordId: string) {
    super("A different verified value already exists.", "FACT_CONFLICT");
    this.name = "FactConflictError";
  }
}

async function activeActorMember(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext
): Promise<{ id: string }> {
  if (tenant.actorId === null) {
    throw new KnowledgeValidationError("An authenticated actor is required.");
  }
  const member = await transaction.organizationMember.findFirst({
    where: {
      organizationId: tenant.organizationId,
      userId: tenant.actorId,
      status: "ACTIVE"
    },
    select: { id: true }
  });
  if (member === null) {
    throw new KnowledgeInvalidReferenceError(
      "Actor is not an active member of the organization."
    );
  }
  return member;
}

async function lockReviewTask(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  input: VerifyRevisionInput,
  subjectType: "FACT_REVISION" | "EVIDENCE_REVISION",
  subjectId: string
): Promise<ReviewTask> {
  await transaction.$queryRaw`
    SELECT "id"
    FROM "governance_review_task"
    WHERE "organization_id" = ${tenant.organizationId}::uuid
      AND "id" = ${input.reviewTaskId}::uuid
    FOR UPDATE
  `;
  const task = await transaction.reviewTask.findFirst({
    where: {
      id: input.reviewTaskId,
      organizationId: tenant.organizationId,
      subjectType,
      subjectId,
      status: { in: ["OPEN", "PARTIALLY_APPROVED"] },
      rowVersion: input.reviewTaskVersion
    }
  });
  if (task === null) {
    throw new OptimisticConcurrencyError();
  }
  return task;
}

async function appendFinalReviewDecision(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  task: ReviewTask,
  reviewerId: string,
  decision: "APPROVE" | "REJECT",
  reason: string
): Promise<void> {
  const decisionNo = await transaction.reviewDecision.count({
    where: {
      organizationId: tenant.organizationId,
      reviewTaskId: task.id
    }
  });
  await transaction.reviewDecision.create({
    data: {
      id: randomUUID(),
      organizationId: tenant.organizationId,
      reviewTaskId: task.id,
      decisionNo: decisionNo + 1,
      decision,
      reason: reason.normalize("NFKC").trim(),
      fieldPaths: ["/"],
      decidedBy: reviewerId
    }
  });
}

function asJson(value: unknown): Prisma.InputJsonValue {
  return value as Prisma.InputJsonValue;
}

function normalizeCode(value: string): string {
  const normalized = value.normalize("NFKC").trim().toUpperCase();
  if (!CODE_PATTERN.test(normalized)) {
    throw new KnowledgeValidationError(
      "Code must match ^[A-Z][A-Z0-9._-]{0,63}$ after normalization."
    );
  }
  return normalized;
}

function date(value: string | undefined, field: string): Date | undefined {
  if (value === undefined) return undefined;
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) {
    throw new KnowledgeValidationError(`${field} must be an ISO date-time.`);
  }
  return parsed;
}

function commandResponse(
  tenant: TenantContext,
  id: string,
  resourceType: string,
  version: number,
  status: string,
  revisionId?: string
): KnowledgeCommandResponse {
  return {
    data: {
      id,
      resourceType,
      version,
      status,
      ...(revisionId === undefined ? {} : { revisionId })
    },
    meta: { correlationId: tenant.correlationId }
  };
}

type FactValueData = {
  valueType: AttributeValueType;
  textValue?: string;
  integerValue?: bigint;
  decimalValue?: Prisma.Decimal;
  booleanValue?: boolean;
  dateValue?: Date;
  durationSeconds?: bigint;
  enumValue?: string;
  measurementValue?: Prisma.Decimal;
  rangeMin?: Prisma.Decimal;
  rangeMax?: Prisma.Decimal;
  unitCode?: string;
  jsonValue?: Prisma.InputJsonValue;
  referenceType?: string;
  referenceId?: string;
  valueCanonical: string;
  valueHash: string;
};

function decimal(value: string, field: string): Prisma.Decimal {
  try {
    return new Prisma.Decimal(value);
  } catch {
    throw new KnowledgeValidationError(`${field} must be a decimal string.`);
  }
}

function canonicalFactValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => canonicalFactValue(item));
  if (value !== null && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([key, item]) => [key, canonicalFactValue(item)])
    );
  }
  return value;
}

export function factValueData(value: FactTypedValue): FactValueData {
  const canonical: Record<string, unknown> = { valueType: value.valueType };
  let fields: Omit<FactValueData, "valueHash" | "valueCanonical">;
  switch (value.valueType) {
    case "TEXT": {
      const textValue = value.textValue.normalize("NFKC").trim();
      if (textValue.length < 1 || textValue.length > 10_000) {
        throw new KnowledgeValidationError("textValue must contain 1-10000 characters.");
      }
      fields = { valueType: value.valueType, textValue };
      canonical.textValue = textValue;
      break;
    }
    case "INTEGER": {
      let integerValue: bigint;
      try {
        integerValue = BigInt(value.integerValue);
      } catch {
        throw new KnowledgeValidationError("integerValue must be an integer string.");
      }
      fields = { valueType: value.valueType, integerValue };
      canonical.integerValue = integerValue.toString();
      break;
    }
    case "DECIMAL": {
      const decimalValue = decimal(value.decimalValue, "decimalValue");
      fields = { valueType: value.valueType, decimalValue };
      canonical.decimalValue = decimalValue.toFixed();
      break;
    }
    case "BOOLEAN":
      fields = { valueType: value.valueType, booleanValue: value.booleanValue };
      canonical.booleanValue = value.booleanValue;
      break;
    case "DATE": {
      if (!/^\d{4}-\d{2}-\d{2}$/u.test(value.dateValue)) {
        throw new KnowledgeValidationError("dateValue must use YYYY-MM-DD.");
      }
      const dateValue = new Date(`${value.dateValue}T00:00:00.000Z`);
      fields = { valueType: value.valueType, dateValue };
      canonical.dateValue = value.dateValue;
      break;
    }
    case "DURATION": {
      let durationSeconds: bigint;
      try {
        durationSeconds = BigInt(value.durationSeconds);
      } catch {
        throw new KnowledgeValidationError("durationSeconds must be an integer string.");
      }
      if (durationSeconds < 0n) {
        throw new KnowledgeValidationError("durationSeconds must be non-negative.");
      }
      fields = { valueType: value.valueType, durationSeconds };
      canonical.durationSeconds = durationSeconds.toString();
      break;
    }
    case "ENUM": {
      const enumValue = value.enumValue.normalize("NFKC").trim();
      if (enumValue.length < 1 || enumValue.length > 200) {
        throw new KnowledgeValidationError("enumValue must contain 1-200 characters.");
      }
      fields = { valueType: value.valueType, enumValue };
      canonical.enumValue = enumValue;
      break;
    }
    case "MEASUREMENT": {
      const measurementValue = decimal(value.measurementValue, "measurementValue");
      const unitCode = value.unitCode.normalize("NFKC").trim().toUpperCase();
      if (unitCode.length < 1 || unitCode.length > 32) {
        throw new KnowledgeValidationError("unitCode must contain 1-32 characters.");
      }
      fields = { valueType: value.valueType, measurementValue, unitCode };
      canonical.measurementValue = measurementValue.toFixed();
      canonical.unitCode = unitCode;
      break;
    }
    case "RANGE": {
      const rangeMin = decimal(value.rangeMin, "rangeMin");
      const rangeMax = decimal(value.rangeMax, "rangeMax");
      if (rangeMin.greaterThan(rangeMax)) {
        throw new KnowledgeValidationError("rangeMin cannot exceed rangeMax.");
      }
      const unitCode = value.unitCode.normalize("NFKC").trim().toUpperCase();
      if (unitCode.length < 1 || unitCode.length > 32) {
        throw new KnowledgeValidationError("unitCode must contain 1-32 characters.");
      }
      fields = { valueType: value.valueType, rangeMin, rangeMax, unitCode };
      canonical.rangeMin = rangeMin.toFixed();
      canonical.rangeMax = rangeMax.toFixed();
      canonical.unitCode = unitCode;
      break;
    }
    case "LIST":
      if (value.jsonValue.length > 1000) {
        throw new KnowledgeValidationError("LIST values may contain at most 1000 items.");
      }
      fields = { valueType: value.valueType, jsonValue: asJson(value.jsonValue) };
      canonical.jsonValue = value.jsonValue;
      break;
    case "STRUCTURED_JSON":
      fields = { valueType: value.valueType, jsonValue: asJson(value.jsonValue) };
      canonical.jsonValue = value.jsonValue;
      break;
    case "REFERENCE":
      fields = {
        valueType: value.valueType,
        referenceType: value.referenceType.normalize("NFKC").trim().toUpperCase(),
        referenceId: value.referenceId
      };
      canonical.referenceType = fields.referenceType;
      canonical.referenceId = value.referenceId;
      break;
  }
  const valueCanonical = JSON.stringify(canonicalFactValue(canonical));
  return {
    ...fields,
    valueCanonical,
    valueHash: canonicalJsonHash(canonical)
  };
}

async function assertSubject(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  type: string,
  id: string
): Promise<void> {
  const where = { id, organizationId: tenant.organizationId };
  const subject =
    type === "PRODUCT_FAMILY"
      ? await transaction.productFamily.findFirst({ where, select: { id: true } })
      : type === "PRODUCT_MODEL"
        ? await transaction.productModel.findFirst({ where, select: { id: true } })
        : type === "PRODUCT_VARIANT"
          ? await transaction.productVariant.findFirst({ where, select: { id: true } })
          : type === "TRADE_ITEM"
            ? await transaction.tradeItem.findFirst({ where, select: { id: true } })
            : type === "FACILITY"
              ? await transaction.facility.findFirst({ where, select: { id: true } })
              : null;
  if (subject === null) {
    throw new KnowledgeInvalidReferenceError("Subject does not exist in the active organization.");
  }
}

async function attributeForFact(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  id: string,
  scope: "GLOBAL" | "TENANT"
): Promise<AttributeDefinition> {
  const definition = await transaction.attributeDefinition.findFirst({
    where: {
      id,
      scope,
      ...(scope === "GLOBAL"
        ? { organizationId: null }
        : { organizationId: tenant.organizationId })
    }
  });
  if (definition === null) {
    throw new KnowledgeInvalidReferenceError("Attribute Definition is not visible to this organization.");
  }
  return definition;
}

async function assertReferenceValue(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  attribute: AttributeDefinition,
  value: FactTypedValue
): Promise<void> {
  if (value.valueType !== "REFERENCE") return;
  const referenceType = value.referenceType.normalize("NFKC").trim().toUpperCase();
  const schema =
    attribute.jsonSchema !== null &&
    typeof attribute.jsonSchema === "object" &&
    !Array.isArray(attribute.jsonSchema)
      ? (attribute.jsonSchema as Record<string, unknown>)
      : {};
  const referenceTypes = schema["referenceTypes"];
  if (
    !Array.isArray(referenceTypes) ||
    referenceTypes.length === 0 ||
    !referenceTypes.every((item) => typeof item === "string") ||
    !referenceTypes.includes(referenceType)
  ) {
    throw new KnowledgeValidationError(
      "REFERENCE type is not allowed by the Attribute Definition.",
      "ATTRIBUTE_TYPE_MISMATCH"
    );
  }
  const where = { id: value.referenceId, organizationId: tenant.organizationId };
  const target =
    referenceType === "PARTY"
      ? await transaction.party.findFirst({ where, select: { id: true } })
      : referenceType === "FACILITY"
        ? await transaction.facility.findFirst({ where, select: { id: true } })
        : referenceType === "BRAND"
          ? await transaction.brand.findFirst({ where, select: { id: true } })
          : referenceType === "PRODUCT_FAMILY"
            ? await transaction.productFamily.findFirst({ where, select: { id: true } })
            : referenceType === "PRODUCT_DESIGN"
              ? await transaction.productDesign.findFirst({ where, select: { id: true } })
              : referenceType === "PRODUCT_MODEL"
                ? await transaction.productModel.findFirst({ where, select: { id: true } })
                : referenceType === "PRODUCT_VARIANT"
                  ? await transaction.productVariant.findFirst({ where, select: { id: true } })
                  : referenceType === "TRADE_ITEM"
                    ? await transaction.tradeItem.findFirst({ where, select: { id: true } })
                    : referenceType === "DIGITAL_ASSET"
                      ? await transaction.digitalAsset.findFirst({ where, select: { id: true } })
                      : referenceType === "DOCUMENT"
                        ? await transaction.document.findFirst({ where, select: { id: true } })
                        : null;
  if (target === null) {
    throw new KnowledgeInvalidReferenceError(
      "REFERENCE target does not exist in the active organization."
    );
  }
}

function factRevisionData(
  input: CreateFactRevisionInput,
  value: FactValueData,
  revisionNo: number,
  organizationId: string,
  factRecordId: string
): Prisma.FactRevisionUncheckedCreateInput {
  const validFrom = date(input.validFrom, "validFrom");
  const validUntil = date(input.validUntil, "validUntil");
  if (validFrom !== undefined && validUntil !== undefined && validUntil < validFrom) {
    throw new KnowledgeValidationError("validUntil cannot be before validFrom.");
  }
  return {
    id: randomUUID(),
    organizationId,
    factRecordId,
    revisionNo,
    ...value,
    sourceType: input.sourceType,
    sourceReference: input.sourceReference ?? null,
    validFrom: validFrom ?? null,
    validUntil: validUntil ?? null,
    updatedAt: new Date()
  };
}

export async function createFact(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateFactInput
): Promise<KnowledgeCommandResponse> {
  const factId = randomUUID();
  const revisionId = randomUUID();
  const value = factValueData(input.value);
  const response = commandResponse(tenant, factId, "fact_record", 1, "DRAFT", revisionId);
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "knowledge.fact.create",
    idempotencyKey,
    request: input,
    responseStatus: 201,
    audit: {
      action: "knowledge.fact.created",
      resourceType: "fact_record",
      resourceId: factId,
      summary: { subjectType: input.subjectType, status: "DRAFT" }
    },
    revision: {
      entityType: "fact_record",
      entityId: factId,
      entityVersion: 1,
      payloadHash: canonicalJsonHash({ id: factId, status: "DRAFT", valueHash: value.valueHash }),
      changeSummary: { operation: "CREATE", status: "DRAFT" }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: "knowledge.fact.created.v1",
      subject: `fact-record/${factId}`,
      aggregateType: "fact_record",
      aggregateId: factId,
      aggregateVersion: 1,
      classification: "INTERNAL",
      payload: {
        id: factId,
        revisionId,
        aggregateVersion: 1,
        status: "DRAFT",
        impactDomains: ["FACT"]
      }
    },
    execute: async (transaction) => {
      await assertSubject(transaction, tenant, input.subjectType, input.subjectId);
      const attribute = await attributeForFact(
        transaction,
        tenant,
        input.attributeDefinitionId,
        input.attributeScope
      );
      if (attribute.valueType !== input.value.valueType) {
        throw new KnowledgeValidationError(
          "Fact value type does not match Attribute Definition.",
          "ATTRIBUTE_TYPE_MISMATCH"
        );
      }
      await assertReferenceValue(transaction, tenant, attribute, input.value);
      await transaction.factRecord.create({
        data: {
          id: factId,
          organizationId: tenant.organizationId,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          attributeDefinitionId: input.attributeDefinitionId,
          attributeScope: input.attributeScope,
          attributeOrganizationId:
            input.attributeScope === "TENANT" ? tenant.organizationId : null,
          updatedAt: new Date()
        }
      });
      const revisionInput: CreateFactRevisionInput = {
        value: input.value,
        sourceType: input.sourceType,
        ...(input.sourceReference === undefined ? {} : { sourceReference: input.sourceReference }),
        ...(input.validFrom === undefined ? {} : { validFrom: input.validFrom }),
        ...(input.validUntil === undefined ? {} : { validUntil: input.validUntil })
      };
      await transaction.factRevision.create({
        data: {
          ...factRevisionData(revisionInput, value, 1, tenant.organizationId, factId),
          id: revisionId
        }
      });
      await transaction.factRecord.update({
        where: { id: factId },
        data: { currentRevisionId: revisionId }
      });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function appendFactRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  factId: string,
  expectedVersion: number,
  input: CreateFactRevisionInput
): Promise<KnowledgeCommandResponse> {
  const revisionId = randomUUID();
  const version = expectedVersion + 1;
  const value = factValueData(input.value);
  const response = commandResponse(tenant, factId, "fact_record", version, "DRAFT", revisionId);
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "knowledge.fact.revision.create",
    idempotencyKey,
    request: { factId, expectedVersion, ...input },
    responseStatus: 201,
    audit: {
      action: "knowledge.fact.revision_created",
      resourceType: "fact_record",
      resourceId: factId,
      summary: { revisionId, status: "DRAFT" }
    },
    revision: {
      entityType: "fact_record",
      entityId: factId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ id: factId, revisionId, valueHash: value.valueHash }),
      changeSummary: { operation: "APPEND_REVISION", revisionId }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: "knowledge.fact.revision_created.v1",
      subject: `fact-record/${factId}`,
      aggregateType: "fact_record",
      aggregateId: factId,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: { id: factId, revisionId, aggregateVersion: version, status: "DRAFT", impactDomains: ["FACT"] }
    },
    execute: async (transaction) => {
      const record = await transaction.factRecord.findFirst({
        where: { id: factId, organizationId: tenant.organizationId },
        include: { directAttributeDefinition: true, revisions: { orderBy: { revisionNo: "desc" }, take: 1 } }
      });
      if (record === null) throw new KnowledgeNotFoundError("Fact");
      if (record.directAttributeDefinition.valueType !== input.value.valueType) {
        throw new KnowledgeValidationError(
          "Fact value type does not match Attribute Definition.",
          "ATTRIBUTE_TYPE_MISMATCH"
        );
      }
      await assertReferenceValue(
        transaction,
        tenant,
        record.directAttributeDefinition,
        input.value
      );
      await transaction.factRevision.create({
        data: {
          ...factRevisionData(
            input,
            value,
            (record.revisions[0]?.revisionNo ?? 0) + 1,
            tenant.organizationId,
            factId
          ),
          id: revisionId
        }
      });
      const updated = await transaction.factRecord.updateMany({
        where: { id: factId, organizationId: tenant.organizationId, rowVersion: expectedVersion },
        data: { rowVersion: { increment: 1 }, currentRevisionId: revisionId }
      });
      assertExpectedAggregateVersion(updated.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

async function submitRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  revisionId: string,
  expectedVersion: number,
  kind: "fact" | "evidence"
): Promise<KnowledgeCommandResponse> {
  const version = expectedVersion + 1;
  const response = commandResponse(
    tenant,
    revisionId,
    `${kind}_revision`,
    version,
    "PENDING_REVIEW"
  );
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: `knowledge.${kind}.submit`,
    idempotencyKey,
    request: { revisionId, expectedVersion },
    responseStatus: 200,
    audit: {
      action: `knowledge.${kind}.submitted`,
      resourceType: `${kind}_revision`,
      resourceId: revisionId,
      summary: { status: "PENDING_REVIEW" }
    },
    revision: {
      entityType: `${kind}_revision`,
      entityId: revisionId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ revisionId, status: "PENDING_REVIEW" }),
      changeSummary: { operation: "SUBMIT", status: "PENDING_REVIEW" }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: `knowledge.${kind}.submitted.v1`,
      subject: `${kind}-revision/${revisionId}`,
      aggregateType: `${kind}_revision`,
      aggregateId: revisionId,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: { revisionId, aggregateVersion: version, status: "PENDING_REVIEW", impactDomains: ["FACT"] }
    },
    execute: async (transaction) => {
      const result =
        kind === "fact"
          ? await transaction.factRevision.updateMany({
              where: {
                id: revisionId,
                organizationId: tenant.organizationId,
                status: { in: ["DRAFT", "CANDIDATE"] },
                rowVersion: expectedVersion
              },
              data: { status: "PENDING_REVIEW", submittedAt: new Date(), rowVersion: { increment: 1 } }
            })
          : await transaction.evidenceRevision.updateMany({
              where: {
                id: revisionId,
                organizationId: tenant.organizationId,
                status: "DRAFT",
                rowVersion: expectedVersion
              },
              data: { status: "PENDING_REVIEW", submittedAt: new Date(), rowVersion: { increment: 1 } }
            });
      assertExpectedAggregateVersion(result.count);
      const task = await transaction.reviewTask.create({
        data: {
          id: randomUUID(),
          organizationId: tenant.organizationId,
          subjectType: kind === "fact" ? "FACT_REVISION" : "EVIDENCE_REVISION",
          subjectId: revisionId,
          updatedAt: new Date()
        }
      });
      await transaction.outboxEvent.create({
        data: {
          id: randomUUID(),
          organizationId: tenant.organizationId,
          source: "/omnicommerce/governance",
          eventType: "governance.review.task_created.v1",
          subject: `${kind}-revision/${revisionId}`,
          aggregateType: "review_task",
          aggregateId: task.id,
          aggregateVersion: 1,
          payload: {
            id: task.id,
            subjectType:
              kind === "fact" ? "FACT_REVISION" : "EVIDENCE_REVISION",
            subjectId: revisionId,
            aggregateVersion: 1,
            impactDomains: ["GOVERNANCE"]
          },
          classification: "INTERNAL",
          correlationId: tenant.correlationId,
          causationId: tenant.causationId ?? null
        }
      });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export function submitFactRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  revisionId: string,
  expectedVersion: number
): Promise<KnowledgeCommandResponse> {
  return submitRevision(prisma, tenant, key, revisionId, expectedVersion, "fact");
}

export async function createEvidence(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  input: CreateEvidenceInput
): Promise<KnowledgeCommandResponse> {
  const id = randomUUID();
  const revisionId = randomUUID();
  const response = commandResponse(tenant, id, "evidence", 1, "DRAFT", revisionId);
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "knowledge.evidence.create",
    idempotencyKey,
    request: input,
    responseStatus: 201,
    audit: {
      action: "knowledge.evidence.created",
      resourceType: "evidence",
      resourceId: id,
      summary: { evidenceType: input.evidenceType, status: "DRAFT" }
    },
    revision: {
      entityType: "evidence",
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash({ id, revisionId, status: "DRAFT" }),
      changeSummary: { operation: "CREATE", revisionId }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: "knowledge.evidence.created.v1",
      subject: `evidence/${id}`,
      aggregateType: "evidence",
      aggregateId: id,
      aggregateVersion: 1,
      classification: "CONFIDENTIAL",
      payload: { id, revisionId, aggregateVersion: 1, status: "DRAFT", impactDomains: ["FACT"] }
    },
    execute: async (transaction) => {
      if (input.scope !== "GENERAL") {
        if (input.scopeSubjectId === undefined) {
          throw new KnowledgeValidationError("scopeSubjectId is required for scoped Evidence.");
        }
        await assertSubject(transaction, tenant, input.scope, input.scopeSubjectId);
      }
      await transaction.evidence.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          code: normalizeCode(input.code),
          evidenceType: input.evidenceType,
          updatedAt: new Date()
        }
      });
      await transaction.evidenceRevision.create({
        data: {
          id: revisionId,
          organizationId: tenant.organizationId,
          evidenceId: id,
          revisionNo: 1,
          scope: input.scope,
          scopeSubjectId: input.scopeSubjectId ?? null,
          summary: input.summary?.normalize("NFKC").trim() ?? null,
          validFrom: date(input.validFrom, "validFrom") ?? null,
          validUntil: date(input.validUntil, "validUntil") ?? null,
          updatedAt: new Date()
        }
      });
      await transaction.evidence.update({ where: { id }, data: { currentRevisionId: revisionId } });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function appendEvidenceRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  evidenceId: string,
  expectedVersion: number,
  input: CreateEvidenceRevisionInput
): Promise<KnowledgeCommandResponse> {
  const revisionId = randomUUID();
  const version = expectedVersion + 1;
  const response = commandResponse(tenant, evidenceId, "evidence", version, "DRAFT", revisionId);
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "knowledge.evidence.revision.create",
    idempotencyKey,
    request: { evidenceId, expectedVersion, ...input },
    responseStatus: 201,
    audit: {
      action: "knowledge.evidence.revision_created",
      resourceType: "evidence",
      resourceId: evidenceId,
      summary: { revisionId, status: "DRAFT" }
    },
    revision: {
      entityType: "evidence",
      entityId: evidenceId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ evidenceId, revisionId }),
      changeSummary: { operation: "APPEND_REVISION", revisionId }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: "knowledge.evidence.revision_created.v1",
      subject: `evidence/${evidenceId}`,
      aggregateType: "evidence",
      aggregateId: evidenceId,
      aggregateVersion: version,
      classification: "CONFIDENTIAL",
      payload: { id: evidenceId, revisionId, aggregateVersion: version, status: "DRAFT", impactDomains: ["FACT"] }
    },
    execute: async (transaction) => {
      const evidence = await transaction.evidence.findFirst({
        where: { id: evidenceId, organizationId: tenant.organizationId },
        include: { revisions: { orderBy: { revisionNo: "desc" }, take: 1 } }
      });
      if (evidence === null) throw new KnowledgeNotFoundError("Evidence");
      if (input.scope !== "GENERAL") {
        if (input.scopeSubjectId === undefined) {
          throw new KnowledgeValidationError("scopeSubjectId is required for scoped Evidence.");
        }
        await assertSubject(transaction, tenant, input.scope, input.scopeSubjectId);
      }
      await transaction.evidenceRevision.create({
        data: {
          id: revisionId,
          organizationId: tenant.organizationId,
          evidenceId,
          revisionNo: (evidence.revisions[0]?.revisionNo ?? 0) + 1,
          scope: input.scope,
          scopeSubjectId: input.scopeSubjectId ?? null,
          summary: input.summary?.normalize("NFKC").trim() ?? null,
          validFrom: date(input.validFrom, "validFrom") ?? null,
          validUntil: date(input.validUntil, "validUntil") ?? null,
          updatedAt: new Date()
        }
      });
      const updated = await transaction.evidence.updateMany({
        where: { id: evidenceId, organizationId: tenant.organizationId, rowVersion: expectedVersion },
        data: { rowVersion: { increment: 1 }, currentRevisionId: revisionId }
      });
      assertExpectedAggregateVersion(updated.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export function submitEvidenceRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  revisionId: string,
  expectedVersion: number
): Promise<KnowledgeCommandResponse> {
  return submitRevision(prisma, tenant, key, revisionId, expectedVersion, "evidence");
}

async function linkCommand(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  kind: "document" | "fact",
  revisionId: string,
  input: CreateEvidenceDocumentLinkInput | CreateFactEvidenceLinkInput
): Promise<KnowledgeCommandResponse> {
  const id = randomUUID();
  const response = commandResponse(tenant, id, `${kind}_evidence_link`, 1, "ACTIVE");
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: `knowledge.${kind}.evidence_link.create`,
    idempotencyKey,
    request: { revisionId, ...input },
    responseStatus: 201,
    audit: {
      action: `knowledge.${kind}.evidence_link.created`,
      resourceType: `${kind}_evidence_link`,
      resourceId: id
    },
    revision: {
      entityType: `${kind}_evidence_link`,
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash({ id, revisionId }),
      changeSummary: { operation: "CREATE" }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: `knowledge.${kind}.evidence_link.created.v1`,
      subject: `${kind}-evidence-link/${id}`,
      aggregateType: `${kind}_evidence_link`,
      aggregateId: id,
      aggregateVersion: 1,
      classification: "CONFIDENTIAL",
      payload: { id, revisionId, aggregateVersion: 1, impactDomains: ["FACT"] }
    },
    execute: async (transaction) => {
      if (kind === "document") {
        const documentInput = input as CreateEvidenceDocumentLinkInput;
        const revision = await transaction.evidenceRevision.findFirst({
          where: { id: revisionId, organizationId: tenant.organizationId }
        });
        if (revision === null) throw new KnowledgeInvalidReferenceError("Evidence Revision is invalid.");
        if (revision.status !== "DRAFT") {
          throw new KnowledgeStateConflictError("Evidence links can only be added to DRAFT revisions.");
        }
        const anchor = await transaction.sourceAnchor.findFirst({
          where: {
            id: documentInput.sourceAnchorId,
            documentVersionId: documentInput.documentVersionId,
            organizationId: tenant.organizationId
          }
        });
        if (anchor === null) {
          throw new KnowledgeValidationError(
            "Source Anchor must belong to the Document Version.",
            "SOURCE_ANCHOR_MISMATCH"
          );
        }
        await transaction.evidenceDocumentLink.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            evidenceRevisionId: revisionId,
            documentVersionId: documentInput.documentVersionId,
            sourceAnchorId: documentInput.sourceAnchorId
          }
        });
      } else {
        const factInput = input as CreateFactEvidenceLinkInput;
        const [fact, evidence] = await Promise.all([
          transaction.factRevision.findFirst({
            where: { id: revisionId, organizationId: tenant.organizationId }
          }),
          transaction.evidenceRevision.findFirst({
            where: { id: factInput.evidenceRevisionId, organizationId: tenant.organizationId }
          })
        ]);
        if (fact === null || evidence === null) {
          throw new KnowledgeInvalidReferenceError("Fact or Evidence Revision is invalid.");
        }
        if (fact.status !== "DRAFT" && fact.status !== "CANDIDATE") {
          throw new KnowledgeStateConflictError(
            "Fact Evidence links can only be added to DRAFT or CANDIDATE revisions."
          );
        }
        await transaction.factEvidenceLink.create({
          data: {
            id,
            organizationId: tenant.organizationId,
            factRevisionId: revisionId,
            evidenceRevisionId: factInput.evidenceRevisionId,
            relation: factInput.relation
          }
        });
      }
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export function addEvidenceDocumentLink(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  evidenceRevisionId: string,
  input: CreateEvidenceDocumentLinkInput
): Promise<KnowledgeCommandResponse> {
  return linkCommand(prisma, tenant, key, "document", evidenceRevisionId, input);
}

export function addFactEvidenceLink(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  factRevisionId: string,
  input: CreateFactEvidenceLinkInput
): Promise<KnowledgeCommandResponse> {
  return linkCommand(prisma, tenant, key, "fact", factRevisionId, input);
}

export async function verifyEvidenceRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  revisionId: string,
  expectedVersion: number,
  input: VerifyRevisionInput
): Promise<KnowledgeCommandResponse> {
  const version = expectedVersion + 1;
  const response = commandResponse(tenant, revisionId, "evidence_revision", version, "VERIFIED");
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "knowledge.evidence.verify",
    idempotencyKey,
    request: { revisionId, expectedVersion, ...input },
    responseStatus: 200,
    audit: {
      action: "knowledge.evidence.verified",
      resourceType: "evidence_revision",
      resourceId: revisionId,
      summary: { status: "VERIFIED" }
    },
    revision: {
      entityType: "evidence_revision",
      entityId: revisionId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ revisionId, status: "VERIFIED" }),
      changeSummary: { operation: "VERIFY", status: "VERIFIED" }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type: "knowledge.evidence.verified.v1",
      subject: `evidence-revision/${revisionId}`,
      aggregateType: "evidence_revision",
      aggregateId: revisionId,
      aggregateVersion: version,
      classification: "CONFIDENTIAL",
      payload: { revisionId, aggregateVersion: version, status: "VERIFIED", impactDomains: ["FACT"] }
    },
    execute: async (transaction) => {
      const lockedRoots = await transaction.$queryRaw<Array<{ id: string }>>`
        SELECT evidence."id"
        FROM "knowledge_evidence" AS evidence
        INNER JOIN "knowledge_evidence_revision" AS revision
          ON revision."evidence_id" = evidence."id"
         AND revision."organization_id" = evidence."organization_id"
        WHERE evidence."organization_id" = ${tenant.organizationId}::uuid
          AND revision."id" = ${revisionId}::uuid
        FOR UPDATE OF evidence
      `;
      if (lockedRoots.length !== 1) {
        throw new KnowledgeNotFoundError("Evidence Revision");
      }
      await transaction.$queryRaw`
        SELECT "id"
        FROM "knowledge_evidence_revision"
        WHERE "organization_id" = ${tenant.organizationId}::uuid
          AND "id" = ${revisionId}::uuid
        FOR UPDATE
      `;
      const [root, revision] = await Promise.all([
        transaction.evidence.findFirst({
          where: {
            id: lockedRoots[0]!.id,
            organizationId: tenant.organizationId
          },
          select: {
            id: true,
            rowVersion: true,
            currentRevisionId: true
          }
        }),
        transaction.evidenceRevision.findFirst({
          where: { id: revisionId, organizationId: tenant.organizationId },
          include: { documentLinks: true }
        })
      ]);
      if (root === null) throw new KnowledgeNotFoundError("Evidence");
      if (revision === null) throw new KnowledgeNotFoundError("Evidence Revision");
      if (root.currentRevisionId !== revisionId) {
        throw new OptimisticConcurrencyError();
      }
      if (revision.documentLinks.length === 0) {
        throw new KnowledgeValidationError(
          "Evidence requires a Document Version and Source Anchor.",
          "EVIDENCE_REQUIRED"
        );
      }
      if (revision.status !== "PENDING_REVIEW" || revision.rowVersion !== expectedVersion) {
        throw new OptimisticConcurrencyError();
      }
      const reviewer = await activeActorMember(transaction, tenant);
      const task = await lockReviewTask(
        transaction,
        tenant,
        input,
        "EVIDENCE_REVISION",
        revisionId
      );
      const previousVerified = await transaction.evidenceRevision.findFirst({
        where: {
          organizationId: tenant.organizationId,
          evidenceId: revision.evidenceId,
          id: { not: revisionId },
          status: "VERIFIED"
        },
        orderBy: { revisionNo: "desc" }
      });
      if (previousVerified !== null) {
        await transaction.evidenceRevision.update({
          where: { id: previousVerified.id },
          data: {
            status: "SUPERSEDED",
            rowVersion: { increment: 1 }
          }
        });
      }
      const updated = await transaction.evidenceRevision.updateMany({
        where: {
          id: revisionId,
          organizationId: tenant.organizationId,
          status: "PENDING_REVIEW",
          rowVersion: expectedVersion
        },
        data: { status: "VERIFIED", verifiedAt: new Date(), rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(updated.count);
      await transaction.evidence.update({
        where: { id: root.id },
        data: { currentRevisionId: revisionId, rowVersion: { increment: 1 } }
      });
      const taskUpdated = await transaction.reviewTask.updateMany({
        where: { id: task.id, rowVersion: input.reviewTaskVersion },
        data: { status: "DECIDED", rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(taskUpdated.count);
      await appendFinalReviewDecision(
        transaction,
        tenant,
        task,
        reviewer.id,
        "APPROVE",
        input.reason
      );
      if (revision.validUntil !== null) {
        await enqueueBackgroundJob(transaction, {
          organizationId: tenant.organizationId,
          jobType: "knowledge.evidence.expire",
          idempotencyKey: `knowledge.evidence.expire:${revisionId}`,
          payload: { evidenceRevisionId: revisionId },
          availableAt: revision.validUntil,
          correlationId: tenant.correlationId
        });
      }
      await propagateEvidenceVerification(
        transaction,
        tenant,
        revisionId,
        previousVerified?.id
      );
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function verifyFact(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  factId: string,
  expectedVersion: number,
  input: VerifyRevisionInput
): Promise<KnowledgeCommandResponse> {
  const request = { factId, expectedVersion, ...input };
  const replay = await findIdempotentKernelResult<Prisma.JsonObject>(
    prisma,
    tenant,
    "knowledge.fact.verify",
    idempotencyKey,
    request
  );
  if (replay !== null) {
    if (replay.result === "FACT_CONFLICT") throw new FactConflictError(factId);
    return replay as unknown as KnowledgeCommandResponse;
  }
  const snapshot = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.factRecord.findFirst({
      where: { id: factId, organizationId: tenant.organizationId },
      select: { currentRevisionId: true }
    })
  );
  if (snapshot?.currentRevisionId === null || snapshot?.currentRevisionId === undefined) {
    throw new KnowledgeNotFoundError("Fact");
  }
  const candidateId = snapshot.currentRevisionId;
  const version = expectedVersion + 1;
  const response = commandResponse(tenant, factId, "fact_record", version, "VERIFIED", candidateId);
  try {
    return await executeIdempotentKernelCommand(prisma, {
      tenant,
      scope: "knowledge.fact.verify",
      idempotencyKey,
      request,
      responseStatus: 200,
      audit: {
        action: "knowledge.fact.verified",
        resourceType: "fact_record",
        resourceId: factId,
        summary: { revisionId: candidateId, status: "VERIFIED" }
      },
      revision: {
        entityType: "fact_record",
        entityId: factId,
        entityVersion: version,
        payloadHash: canonicalJsonHash({ factId, revisionId: candidateId, status: "VERIFIED" }),
        changeSummary: { operation: "VERIFY", revisionId: candidateId }
      },
      event: {
        source: "/omnicommerce/knowledge",
        type: "knowledge.fact.verified.v1",
        subject: `fact-record/${factId}`,
        aggregateType: "fact_record",
        aggregateId: factId,
        aggregateVersion: version,
        classification: "CONFIDENTIAL",
        payload: { id: factId, revisionId: candidateId, aggregateVersion: version, status: "VERIFIED", impactDomains: ["FACT"] }
      },
      execute: async (transaction) => {
        await transaction.$queryRaw`
          SELECT "id"
          FROM "knowledge_fact_record"
          WHERE "organization_id" = ${tenant.organizationId}::uuid
            AND "id" = ${factId}::uuid
          FOR UPDATE
        `;
        const record = await transaction.factRecord.findFirst({
          where: {
            id: factId,
            organizationId: tenant.organizationId,
            rowVersion: expectedVersion,
            currentRevisionId: candidateId
          },
          include: {
            currentRevision: {
              include: {
                evidenceLinks: { include: { evidenceRevision: true } }
              }
            },
            revisions: { where: { status: "VERIFIED" } }
          }
        });
        if (record?.currentRevision === null || record?.currentRevision === undefined) {
          throw new OptimisticConcurrencyError();
        }
        const candidate = record.currentRevision;
        if (candidate.status !== "PENDING_REVIEW") {
          throw new KnowledgeStateConflictError("Fact Revision is not pending review.");
        }
        const reviewer = await activeActorMember(transaction, tenant);
        const task = await lockReviewTask(
          transaction,
          tenant,
          input,
          "FACT_REVISION",
          candidate.id
        );
        const now = new Date();
        const supports = candidate.evidenceLinks.filter(
          (link) =>
            (link.relation === "SUPPORTS" || link.relation === "PARTIALLY_SUPPORTS") &&
            link.evidenceRevision.status === "VERIFIED" &&
            (link.evidenceRevision.validUntil === null || link.evidenceRevision.validUntil > now)
        );
        if (supports.length === 0) {
          throw new KnowledgeValidationError(
            "Verified Fact requires active supporting Evidence.",
            "EVIDENCE_REQUIRED"
          );
        }
        const contradicts = candidate.evidenceLinks.some(
          (link) =>
            link.relation === "CONTRADICTS" &&
            link.evidenceRevision.status === "VERIFIED" &&
            (link.evidenceRevision.validUntil === null || link.evidenceRevision.validUntil > now)
        );
        const currentVerified = record.revisions.find(
          (revision) => revision.id !== candidate.id
        );
        if (
          contradicts ||
          (currentVerified !== undefined &&
            currentVerified.valueHash !== candidate.valueHash)
        ) {
          throw new FactConflictError(factId);
        }
        if (currentVerified !== undefined) {
          await transaction.factRevision.update({
            where: { id: currentVerified.id },
            data: { status: "SUPERSEDED", rowVersion: { increment: 1 } }
          });
        }
        await transaction.factRevision.update({
          where: { id: candidate.id },
          data: {
            status: "VERIFIED",
            verifiedAt: now,
            rowVersion: { increment: 1 }
          }
        });
        const updated = await transaction.factRecord.updateMany({
          where: {
            id: factId,
            organizationId: tenant.organizationId,
            rowVersion: expectedVersion,
            currentRevisionId: candidate.id
          },
          data: {
            rowVersion: { increment: 1 },
            currentRevisionId: candidate.id
          }
        });
        assertExpectedAggregateVersion(updated.count);
        const taskUpdated = await transaction.reviewTask.updateMany({
          where: { id: task.id, rowVersion: input.reviewTaskVersion },
          data: { status: "DECIDED", rowVersion: { increment: 1 } }
        });
        assertExpectedAggregateVersion(taskUpdated.count);
        await appendFinalReviewDecision(
          transaction,
          tenant,
          task,
          reviewer.id,
          "APPROVE",
          input.reason
        );
        return asJson(response) as Prisma.JsonObject;
      }
    }) as unknown as KnowledgeCommandResponse;
  } catch (error) {
    if (!(error instanceof FactConflictError)) throw error;
    await persistFactConflict(
      prisma,
      tenant,
      idempotencyKey,
      request,
      factId,
      candidateId,
      expectedVersion,
      input
    );
    throw error;
  }
}

async function persistFactConflict(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  request: unknown,
  factId: string,
  revisionId: string,
  expectedVersion: number,
  reviewInput: VerifyRevisionInput
): Promise<void> {
  const requestHash = canonicalJsonHash(request);
  await withTenantTransaction(prisma, tenant, async (transaction) => {
    const existing = await transaction.idempotencyRecord.findUnique({
      where: {
        organizationId_scope_key: {
          organizationId: tenant.organizationId,
          scope: "knowledge.fact.verify",
          key
        }
      }
    });
    if (existing !== null) {
      if (existing.requestHash !== requestHash) throw new IdempotencyConflictError();
      return;
    }
    await transaction.$queryRaw`
      SELECT "id"
      FROM "knowledge_fact_record"
      WHERE "organization_id" = ${tenant.organizationId}::uuid
        AND "id" = ${factId}::uuid
      FOR UPDATE
    `;
    const record = await transaction.factRecord.findFirst({
      where: {
        id: factId,
        organizationId: tenant.organizationId,
        rowVersion: expectedVersion,
        currentRevisionId: revisionId
      },
      include: {
        currentRevision: {
          include: {
            evidenceLinks: { include: { evidenceRevision: true } }
          }
        }
      }
    });
    if (record?.currentRevision === null || record?.currentRevision === undefined) {
      throw new OptimisticConcurrencyError();
    }
    const candidate = record.currentRevision;
    if (candidate.status !== "PENDING_REVIEW") {
      throw new KnowledgeStateConflictError("Fact Revision is not pending review.");
    }
    await activeActorMember(transaction, tenant);
    await lockReviewTask(
      transaction,
      tenant,
      reviewInput,
      "FACT_REVISION",
      revisionId
    );
    const now = new Date();
    const contradicts = candidate.evidenceLinks.some(
      (link) =>
        link.relation === "CONTRADICTS" &&
        link.evidenceRevision.status === "VERIFIED" &&
        (link.evidenceRevision.validUntil === null ||
          link.evidenceRevision.validUntil > now)
    );
    const previousVerified = await transaction.factRevision.findFirst({
      where: {
        organizationId: tenant.organizationId,
        factRecordId: factId,
        id: { not: revisionId },
        status: "VERIFIED"
      },
      orderBy: { revisionNo: "desc" }
    });
    const code =
      contradicts ? "CONTRADICTORY_EVIDENCE" : "FACT_VALUE_CONFLICT";
    if (
      !contradicts &&
      (previousVerified === null ||
        previousVerified.valueHash === candidate.valueHash)
    ) {
      throw new KnowledgeStateConflictError(
        "The Fact conflict no longer exists.",
        "RESOURCE_STATE_CONFLICT"
      );
    }
    const updated = await transaction.factRecord.updateMany({
      where: { id: factId, organizationId: tenant.organizationId, rowVersion: expectedVersion },
      data: {
        rowVersion: { increment: 1 },
        ...(previousVerified === null
          ? {}
          : { currentRevisionId: previousVerified.id })
      }
    });
    assertExpectedAggregateVersion(updated.count);
    await transaction.factRevision.update({
      where: { id: revisionId },
      data: { status: "CONFLICTED", rowVersion: { increment: 1 } }
    });
    const issue = await ensureIssue(
      transaction,
      tenant,
      "FACT_RECORD",
      factId,
      code,
      "BLOCKER",
      { revisionId }
    );
    await transaction.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorId: tenant.actorId,
        action: "knowledge.fact.conflict_detected",
        resourceType: "fact_record",
        resourceId: factId,
        correlationId: tenant.correlationId,
        summary: { revisionId, issueId: issue.id, code }
      }
    });
    await transaction.entityRevision.create({
      data: {
        organizationId: tenant.organizationId,
        entityType: "fact_record",
        entityId: factId,
        entityVersion: expectedVersion + 1,
        payloadHash: canonicalJsonHash({ factId, revisionId, status: "CONFLICTED" }),
        actorId: tenant.actorId,
        correlationId: tenant.correlationId,
        changeSummary: { operation: "CONFLICT_DETECTED", revisionId, code }
      }
    });
    await transaction.outboxEvent.create({
      data: {
        id: randomUUID(),
        organizationId: tenant.organizationId,
        source: "/omnicommerce/knowledge",
        eventType: "knowledge.fact.conflict_detected.v1",
        subject: `fact-record/${factId}`,
        aggregateType: "fact_record",
        aggregateId: factId,
        aggregateVersion: expectedVersion + 1,
        payload: { id: factId, revisionId, aggregateVersion: expectedVersion + 1, status: "CONFLICTED", impactDomains: ["FACT"] },
        classification: "CONFIDENTIAL",
        correlationId: tenant.correlationId
      }
    });
    await transaction.idempotencyRecord.create({
      data: {
        organizationId: tenant.organizationId,
        scope: "knowledge.fact.verify",
        key,
        requestHash,
        status: "COMPLETED",
        responseStatus: 409,
        responsePayload: { result: "FACT_CONFLICT", factId },
        expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
        rowVersion: 2
      }
    });
  });
}

export async function expireEvidenceRevision(
  prisma: PrismaClient,
  tenant: TenantContext,
  idempotencyKey: string,
  revisionId: string,
  expectedVersion?: number
): Promise<KnowledgeCommandResponse> {
  const scope = "knowledge.evidence.expire";
  const request = {
    revisionId,
    expectedVersion: expectedVersion ?? null
  };
  const replay = await findIdempotentKernelResult<Prisma.JsonObject>(
    prisma,
    tenant,
    scope,
    idempotencyKey,
    request
  );
  if (replay !== null) {
    return replay as unknown as KnowledgeCommandResponse;
  }
  const requestHash = canonicalJsonHash(request);
  try {
    return await withTenantTransaction(prisma, tenant, async (transaction) => {
      const existing = await transaction.idempotencyRecord.findUnique({
        where: {
          organizationId_scope_key: {
            organizationId: tenant.organizationId,
            scope,
            key: idempotencyKey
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
          throw new OptimisticConcurrencyError();
        }
        return existing.responsePayload as unknown as KnowledgeCommandResponse;
      }
      const idempotency = await transaction.idempotencyRecord.create({
        data: {
          organizationId: tenant.organizationId,
          scope,
          key: idempotencyKey,
          requestHash,
          expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000)
        }
      });
      await transaction.$queryRaw`
        SELECT "id"
        FROM "knowledge_evidence_revision"
        WHERE "organization_id" = ${tenant.organizationId}::uuid
          AND "id" = ${revisionId}::uuid
        FOR UPDATE
      `;
      const current = await transaction.evidenceRevision.findFirst({
        where: { id: revisionId, organizationId: tenant.organizationId }
      });
      if (current === null) {
        throw new KnowledgeNotFoundError("Evidence Revision");
      }
      if (
        current.status === "EXPIRED" ||
        current.status === "SUPERSEDED" ||
        current.status === "REJECTED"
      ) {
        const response = commandResponse(
          tenant,
          revisionId,
          "evidence_revision",
          current.rowVersion,
          current.status
        );
        await transaction.idempotencyRecord.update({
          where: { id: idempotency.id },
          data: {
            status: "COMPLETED",
            responseStatus: 200,
            responsePayload: asJson(response),
            rowVersion: { increment: 1 }
          }
        });
        return response;
      }
      if (current.status !== "VERIFIED") {
        throw new KnowledgeStateConflictError(
          "Only VERIFIED Evidence can be expired."
        );
      }
      if (
        expectedVersion !== undefined &&
        current.rowVersion !== expectedVersion
      ) {
        throw new OptimisticConcurrencyError();
      }
      const version = current.rowVersion + 1;
      const response = commandResponse(
        tenant,
        revisionId,
        "evidence_revision",
        version,
        "EXPIRED"
      );
      const updated = await transaction.evidenceRevision.updateMany({
        where: {
          id: revisionId,
          organizationId: tenant.organizationId,
          status: "VERIFIED",
          rowVersion: current.rowVersion
        },
        data: { status: "EXPIRED", rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(updated.count);
      await transaction.evidence.update({
        where: { id: current.evidenceId },
        data: { rowVersion: { increment: 1 } }
      });
      const affected = await transaction.factEvidenceLink.findMany({
        where: {
          organizationId: tenant.organizationId,
          evidenceRevisionId: revisionId,
          factRevision: { status: "VERIFIED" }
        },
        select: { factRevision: { select: { factRecordId: true } } }
      });
      const factIds = [
        ...new Set(affected.map((link) => link.factRevision.factRecordId))
      ].sort();
      for (const factId of factIds) {
        await lockFactRecord(transaction, tenant.organizationId, factId);
        const fact = await transaction.factRecord.findFirst({
          where: { id: factId, organizationId: tenant.organizationId }
        });
        if (
          fact === null ||
          fact.currentRevisionId === null ||
          fact.currentRevisionId === undefined
        ) {
          continue;
        }
        await ensureIssue(
          transaction,
          tenant,
          "FACT_RECORD",
          factId,
          "EVIDENCE_EXPIRED",
          "ERROR",
          { evidenceRevisionId: revisionId }
        );
        await ensureReviewTask(
          transaction,
          tenant,
          "FACT_REVISION",
          fact.currentRevisionId
        );
        const reevaluated = await transaction.factRecord.update({
          where: { id: factId },
          data: { rowVersion: { increment: 1 } }
        });
        await transaction.auditEvent.create({
          data: {
            organizationId: tenant.organizationId,
            actorId: tenant.actorId,
            action: "knowledge.fact.reevaluation_requested",
            resourceType: "fact_record",
            resourceId: factId,
            correlationId: tenant.correlationId,
            summary: { evidenceRevisionId: revisionId, reason: "EVIDENCE_EXPIRED" }
          }
        });
        await transaction.entityRevision.create({
          data: {
            organizationId: tenant.organizationId,
            entityType: "fact_record",
            entityId: factId,
            entityVersion: reevaluated.rowVersion,
            payloadHash: canonicalJsonHash({
              factId,
              evidenceRevisionId: revisionId,
              operation: "REEVALUATION_REQUESTED"
            }),
            actorId: tenant.actorId,
            correlationId: tenant.correlationId,
            changeSummary: {
              operation: "REEVALUATION_REQUESTED",
              reason: "EVIDENCE_EXPIRED"
            }
          }
        });
        await transaction.outboxEvent.create({
          data: {
            id: randomUUID(),
            organizationId: tenant.organizationId,
            source: "/omnicommerce/knowledge",
            eventType: "knowledge.fact.reevaluation_requested.v1",
            subject: `fact-record/${factId}`,
            aggregateType: "fact_record",
            aggregateId: factId,
            aggregateVersion: reevaluated.rowVersion,
            payload: {
              id: factId,
              evidenceRevisionId: revisionId,
              aggregateVersion: reevaluated.rowVersion,
              impactDomains: ["FACT", "READINESS"]
            },
            classification: "CONFIDENTIAL",
            correlationId: tenant.correlationId,
            causationId: tenant.causationId ?? null
          }
        });
      }
      await transaction.auditEvent.create({
        data: {
          organizationId: tenant.organizationId,
          actorId: tenant.actorId,
          action: "knowledge.evidence.expired",
          resourceType: "evidence_revision",
          resourceId: revisionId,
          correlationId: tenant.correlationId,
          summary: { status: "EXPIRED" }
        }
      });
      await transaction.entityRevision.create({
        data: {
          organizationId: tenant.organizationId,
          entityType: "evidence_revision",
          entityId: revisionId,
          entityVersion: version,
          payloadHash: canonicalJsonHash({ revisionId, status: "EXPIRED" }),
          actorId: tenant.actorId,
          correlationId: tenant.correlationId,
          causationId: tenant.causationId ?? null,
          changeSummary: { operation: "EXPIRE", status: "EXPIRED" }
        }
      });
      await transaction.outboxEvent.create({
        data: {
          id: randomUUID(),
          organizationId: tenant.organizationId,
          source: "/omnicommerce/knowledge",
          eventType: "knowledge.evidence.expired.v1",
          subject: `evidence-revision/${revisionId}`,
          aggregateType: "evidence_revision",
          aggregateId: revisionId,
          aggregateVersion: version,
          payload: {
            revisionId,
            aggregateVersion: version,
            status: "EXPIRED",
            impactDomains: ["FACT", "READINESS"]
          },
          classification: "CONFIDENTIAL",
          correlationId: tenant.correlationId,
          causationId: tenant.causationId ?? null
        }
      });
      await transaction.idempotencyRecord.update({
        where: { id: idempotency.id },
        data: {
          status: "COMPLETED",
          responseStatus: 200,
          responsePayload: asJson(response),
          rowVersion: { increment: 1 }
        }
      });
      return response;
    });
  } catch (error) {
    if (
      error instanceof Prisma.PrismaClientKnownRequestError &&
      error.code === "P2002"
    ) {
      const concurrentReplay =
        await findIdempotentKernelResult<Prisma.JsonObject>(
          prisma,
          tenant,
          scope,
          idempotencyKey,
          request
        );
      if (concurrentReplay !== null) {
        return concurrentReplay as unknown as KnowledgeCommandResponse;
      }
    }
    throw error;
  }
}

async function lockFactRecord(
  transaction: Prisma.TransactionClient,
  organizationId: string,
  factId: string
): Promise<void> {
  await transaction.$queryRaw`
    SELECT "id"
    FROM "knowledge_fact_record"
    WHERE "organization_id" = ${organizationId}::uuid
      AND "id" = ${factId}::uuid
    FOR UPDATE
  `;
}

async function ensureIssue(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  subjectType: "FACT_RECORD" | "FACT_REVISION" | "EVIDENCE" | "EVIDENCE_REVISION",
  subjectId: string,
  code:
    | "FACT_VALUE_CONFLICT"
    | "CONTRADICTORY_EVIDENCE"
    | "EVIDENCE_EXPIRED"
    | "EVIDENCE_MISSING_DOCUMENT"
    | "EVIDENCE_MISSING_ANCHOR"
    | "ATTRIBUTE_TYPE_MISMATCH"
    | "REVIEW_REQUIRED",
  severity: "INFO" | "WARNING" | "ERROR" | "BLOCKER",
  details?: Prisma.InputJsonValue
): Promise<DataQualityIssue> {
  const existing = await transaction.dataQualityIssue.findFirst({
    where: {
      organizationId: tenant.organizationId,
      subjectType,
      subjectId,
      code,
      status: { in: [...ACTIVE_ISSUE_STATUSES] }
    }
  });
  if (existing !== null) return existing;
  const issue = await transaction.dataQualityIssue.create({
    data: {
      id: randomUUID(),
      organizationId: tenant.organizationId,
      subjectType,
      subjectId,
      code,
      severity,
      ...(details === undefined ? {} : { details }),
      updatedAt: new Date()
    }
  });
  await transaction.auditEvent.create({
    data: {
      organizationId: tenant.organizationId,
      actorId: tenant.actorId,
      action: "governance.data_quality.issue_opened",
      resourceType: "data_quality_issue",
      resourceId: issue.id,
      correlationId: tenant.correlationId,
      summary: { subjectType, subjectId, code, severity }
    }
  });
  await transaction.entityRevision.create({
    data: {
      organizationId: tenant.organizationId,
      entityType: "data_quality_issue",
      entityId: issue.id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash({
        id: issue.id,
        subjectType,
        subjectId,
        code,
        severity
      }),
      actorId: tenant.actorId,
      correlationId: tenant.correlationId,
      changeSummary: { operation: "CREATE", status: "OPEN" }
    }
  });
  await transaction.outboxEvent.create({
    data: {
      id: randomUUID(),
      organizationId: tenant.organizationId,
      source: "/omnicommerce/governance",
      eventType: "governance.data_quality.issue_opened.v1",
      subject: `data-quality-issue/${issue.id}`,
      aggregateType: "data_quality_issue",
      aggregateId: issue.id,
      aggregateVersion: 1,
      payload: {
        id: issue.id,
        subjectType,
        subjectId,
        code,
        severity,
        aggregateVersion: 1,
        impactDomains: ["GOVERNANCE"]
      },
      classification: "INTERNAL",
      correlationId: tenant.correlationId,
      causationId: tenant.causationId ?? null
    }
  });
  return issue;
}

async function ensureReviewTask(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  subjectType: "FACT_REVISION" | "EVIDENCE_REVISION",
  subjectId: string
): Promise<ReviewTask> {
  const existing = await transaction.reviewTask.findFirst({
    where: {
      organizationId: tenant.organizationId,
      subjectType,
      subjectId,
      status: { in: ["OPEN", "PARTIALLY_APPROVED"] }
    }
  });
  if (existing !== null) return existing;
  const task = await transaction.reviewTask.create({
    data: {
      id: randomUUID(),
      organizationId: tenant.organizationId,
      subjectType,
      subjectId,
      updatedAt: new Date()
    }
  });
  await transaction.auditEvent.create({
    data: {
      organizationId: tenant.organizationId,
      actorId: tenant.actorId,
      action: "governance.review.task_created",
      resourceType: "review_task",
      resourceId: task.id,
      correlationId: tenant.correlationId,
      summary: { subjectType, subjectId, status: "OPEN" }
    }
  });
  await transaction.entityRevision.create({
    data: {
      organizationId: tenant.organizationId,
      entityType: "review_task",
      entityId: task.id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash({
        id: task.id,
        subjectType,
        subjectId,
        status: "OPEN"
      }),
      actorId: tenant.actorId,
      correlationId: tenant.correlationId,
      changeSummary: { operation: "CREATE", status: "OPEN" }
    }
  });
  await transaction.outboxEvent.create({
    data: {
      id: randomUUID(),
      organizationId: tenant.organizationId,
      source: "/omnicommerce/governance",
      eventType: "governance.review.task_created.v1",
      subject: `${subjectType.toLowerCase().replaceAll("_", "-")}/${subjectId}`,
      aggregateType: "review_task",
      aggregateId: task.id,
      aggregateVersion: 1,
      payload: {
        id: task.id,
        subjectType,
        subjectId,
        aggregateVersion: 1,
        impactDomains: ["GOVERNANCE"]
      },
      classification: "INTERNAL",
      correlationId: tenant.correlationId,
      causationId: tenant.causationId ?? null
    }
  });
  return task;
}

async function propagateEvidenceVerification(
  transaction: Prisma.TransactionClient,
  tenant: TenantContext,
  revisionId: string,
  supersededRevisionId?: string
): Promise<void> {
  const [contradictionLinks, supersededLinks] = await Promise.all([
    transaction.factEvidenceLink.findMany({
      where: {
        organizationId: tenant.organizationId,
        evidenceRevisionId: revisionId,
        relation: "CONTRADICTS",
        factRevision: { status: "VERIFIED" }
      },
      select: {
        factRevision: { select: { factRecordId: true } }
      }
    }),
    supersededRevisionId === undefined
      ? Promise.resolve([])
      : transaction.factEvidenceLink.findMany({
          where: {
            organizationId: tenant.organizationId,
            evidenceRevisionId: supersededRevisionId,
            factRevision: { status: "VERIFIED" }
          },
          select: {
            factRevision: { select: { factRecordId: true } }
          }
        })
  ]);
  const affected = new Map<string, { contradiction: boolean; superseded: boolean }>();
  for (const link of contradictionLinks) {
    affected.set(link.factRevision.factRecordId, {
      contradiction: true,
      superseded: affected.get(link.factRevision.factRecordId)?.superseded ?? false
    });
  }
  for (const link of supersededLinks) {
    const current = affected.get(link.factRevision.factRecordId);
    affected.set(link.factRevision.factRecordId, {
      contradiction: current?.contradiction ?? false,
      superseded: true
    });
  }
  for (const [factId, reason] of [...affected.entries()].sort(([left], [right]) =>
    left.localeCompare(right)
  )) {
    await lockFactRecord(transaction, tenant.organizationId, factId);
    const fact = await transaction.factRecord.findFirst({
      where: { id: factId, organizationId: tenant.organizationId }
    });
    if (fact?.currentRevisionId === null || fact?.currentRevisionId === undefined) {
      continue;
    }
    await ensureIssue(
      transaction,
      tenant,
      "FACT_RECORD",
      factId,
      reason.contradiction ? "CONTRADICTORY_EVIDENCE" : "REVIEW_REQUIRED",
      reason.contradiction ? "BLOCKER" : "ERROR",
      {
        evidenceRevisionId: revisionId,
        ...(supersededRevisionId === undefined
          ? {}
          : { supersededEvidenceRevisionId: supersededRevisionId })
      }
    );
    await ensureReviewTask(
      transaction,
      tenant,
      "FACT_REVISION",
      fact.currentRevisionId
    );
    const root = await transaction.factRecord.update({
      where: { id: factId },
      data: { rowVersion: { increment: 1 } }
    });
    await transaction.auditEvent.create({
      data: {
        organizationId: tenant.organizationId,
        actorId: tenant.actorId,
        action: "knowledge.fact.reevaluation_requested",
        resourceType: "fact_record",
        resourceId: factId,
        correlationId: tenant.correlationId,
        summary: {
          evidenceRevisionId: revisionId,
          contradiction: reason.contradiction,
          superseded: reason.superseded
        }
      }
    });
    await transaction.entityRevision.create({
      data: {
        organizationId: tenant.organizationId,
        entityType: "fact_record",
        entityId: factId,
        entityVersion: root.rowVersion,
        payloadHash: canonicalJsonHash({
          id: factId,
          evidenceRevisionId: revisionId,
          operation: "REEVALUATION_REQUESTED"
        }),
        actorId: tenant.actorId,
        correlationId: tenant.correlationId,
        changeSummary: {
          operation: "REEVALUATION_REQUESTED",
          contradiction: reason.contradiction,
          superseded: reason.superseded
        }
      }
    });
    if (reason.contradiction) {
      await transaction.outboxEvent.create({
        data: {
          id: randomUUID(),
          organizationId: tenant.organizationId,
          source: "/omnicommerce/knowledge",
          eventType: "knowledge.fact.conflict_detected.v1",
          subject: `fact-record/${factId}`,
          aggregateType: "fact_record",
          aggregateId: factId,
          aggregateVersion: root.rowVersion,
          payload: {
            id: factId,
            evidenceRevisionId: revisionId,
            aggregateVersion: root.rowVersion,
            impactDomains: ["FACT"]
          },
          classification: "CONFIDENTIAL",
          correlationId: tenant.correlationId,
          causationId: tenant.causationId ?? null
        }
      });
    }
    await transaction.outboxEvent.create({
      data: {
        id: randomUUID(),
        organizationId: tenant.organizationId,
        source: "/omnicommerce/knowledge",
        eventType: "knowledge.fact.reevaluation_requested.v1",
        subject: `fact-record/${factId}`,
        aggregateType: "fact_record",
        aggregateId: factId,
        aggregateVersion: root.rowVersion,
        payload: {
          id: factId,
          evidenceRevisionId: revisionId,
          aggregateVersion: root.rowVersion,
          impactDomains: ["FACT", "READINESS"]
        },
        classification: "CONFIDENTIAL",
        correlationId: tenant.correlationId,
        causationId: tenant.causationId ?? null
      }
    });
  }
}

export async function createStewardshipAssignment(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  input: CreateStewardshipAssignmentInput
): Promise<KnowledgeCommandResponse> {
  const id = randomUUID();
  const response = commandResponse(tenant, id, "stewardship_assignment", 1, "ACTIVE");
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "governance.stewardship.create",
    idempotencyKey: key,
    request: input,
    responseStatus: 201,
    audit: { action: "governance.stewardship.created", resourceType: "stewardship_assignment", resourceId: id },
    revision: {
      entityType: "stewardship_assignment",
      entityId: id,
      entityVersion: 1,
      payloadHash: canonicalJsonHash({ id, subjectType: input.subjectType, subjectId: input.subjectId }),
      changeSummary: { operation: "CREATE" }
    },
    event: {
      source: "/omnicommerce/governance",
      type: "governance.stewardship.assignment_created.v1",
      subject: `stewardship-assignment/${id}`,
      aggregateType: "stewardship_assignment",
      aggregateId: id,
      aggregateVersion: 1,
      classification: "INTERNAL",
      payload: { id, aggregateVersion: 1, impactDomains: ["GOVERNANCE"] }
    },
    execute: async (transaction) => {
      const [member, subject] = await Promise.all([
        transaction.organizationMember.findFirst({
          where: { id: input.memberId, organizationId: tenant.organizationId, status: "ACTIVE" }
        }),
        input.subjectType === "FACT_RECORD"
          ? transaction.factRecord.findFirst({ where: { id: input.subjectId, organizationId: tenant.organizationId } })
          : transaction.evidence.findFirst({ where: { id: input.subjectId, organizationId: tenant.organizationId } })
      ]);
      if (member === null || subject === null) {
        throw new KnowledgeInvalidReferenceError("Member or stewardship subject is invalid.");
      }
      await transaction.stewardshipAssignment.create({
        data: {
          id,
          organizationId: tenant.organizationId,
          subjectType: input.subjectType,
          subjectId: input.subjectId,
          memberId: input.memberId,
          role: input.role,
          validFrom: date(input.validFrom, "validFrom")!,
          validUntil: date(input.validUntil, "validUntil") ?? null,
          updatedAt: new Date()
        }
      });
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function revokeStewardshipAssignment(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  id: string,
  expectedVersion: number
): Promise<KnowledgeCommandResponse> {
  const version = expectedVersion + 1;
  const response = commandResponse(tenant, id, "stewardship_assignment", version, "REVOKED");
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "governance.stewardship.revoke",
    idempotencyKey: key,
    request: { id, expectedVersion },
    responseStatus: 200,
    audit: { action: "governance.stewardship.revoked", resourceType: "stewardship_assignment", resourceId: id },
    revision: {
      entityType: "stewardship_assignment",
      entityId: id,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ id, status: "REVOKED" }),
      changeSummary: { operation: "REVOKE" }
    },
    event: {
      source: "/omnicommerce/governance",
      type: "governance.stewardship.assignment_revoked.v1",
      subject: `stewardship-assignment/${id}`,
      aggregateType: "stewardship_assignment",
      aggregateId: id,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: { id, aggregateVersion: version, status: "REVOKED", impactDomains: ["GOVERNANCE"] }
    },
    execute: async (transaction) => {
      const result = await transaction.stewardshipAssignment.updateMany({
        where: { id, organizationId: tenant.organizationId, revokedAt: null, rowVersion: expectedVersion },
        data: { revokedAt: new Date(), rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(result.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function recordReviewDecision(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  taskId: string,
  expectedVersion: number,
  input: CreateReviewDecisionInput
): Promise<KnowledgeCommandResponse> {
  if (tenant.actorId === null) {
    throw new KnowledgeValidationError("A reviewer identity is required.");
  }
  const actorId = tenant.actorId;
  if (input.decision === "APPROVE") {
    throw new KnowledgeStateConflictError("Final approval must use the dedicated Verify command.", "VERIFY_COMMAND_REQUIRED");
  }
  const version = expectedVersion + 1;
  const status = input.decision === "PARTIAL_APPROVE" ? "PARTIALLY_APPROVED" : "DECIDED";
  const response = commandResponse(tenant, taskId, "review_task", version, status);
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "governance.review.decision",
    idempotencyKey: key,
    request: { taskId, expectedVersion, ...input },
    responseStatus: 200,
    audit: {
      action: "governance.review.decision_recorded",
      resourceType: "review_task",
      resourceId: taskId,
      summary: { decision: input.decision, status }
    },
    revision: {
      entityType: "review_task",
      entityId: taskId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ taskId, decision: input.decision, fieldPaths: input.fieldPaths }),
      changeSummary: { operation: "DECISION", decision: input.decision, status }
    },
    event: {
      source: "/omnicommerce/governance",
      type: "governance.review.decision_recorded.v1",
      subject: `review-task/${taskId}`,
      aggregateType: "review_task",
      aggregateId: taskId,
      aggregateVersion: version,
      classification: "CONFIDENTIAL",
      payload: { id: taskId, aggregateVersion: version, decision: input.decision, status, impactDomains: ["GOVERNANCE"] }
    },
    execute: async (transaction) => {
      await transaction.$queryRaw`
        SELECT "id"
        FROM "governance_review_task"
        WHERE "organization_id" = ${tenant.organizationId}::uuid
          AND "id" = ${taskId}::uuid
        FOR UPDATE
      `;
      const task = await transaction.reviewTask.findFirst({
        where: {
          id: taskId,
          organizationId: tenant.organizationId,
          status: { in: ["OPEN", "PARTIALLY_APPROVED"] }
        }
      });
      if (task === null) throw new OptimisticConcurrencyError();
      const reviewer = await transaction.organizationMember.findFirst({
        where: {
          organizationId: tenant.organizationId,
          userId: actorId,
          status: "ACTIVE"
        }
      });
      if (reviewer === null) throw new KnowledgeInvalidReferenceError("Reviewer is not an active organization member.");
      const paths = input.fieldPaths ?? ["/"];
      if (
        paths.length < 1 ||
        paths.length > 100 ||
        paths.some((path) => !path.startsWith("/"))
      ) {
        throw new KnowledgeValidationError("fieldPaths must contain 1-100 JSON Pointers.");
      }
      if (task.subjectType === "FACT_REVISION") {
        const reviewedFact = await transaction.factRevision.findFirst({
          where: {
            id: task.subjectId,
            organizationId: tenant.organizationId
          },
          include: {
            factRecord: {
              include: { directAttributeDefinition: true }
            }
          }
        });
        if (reviewedFact === null) {
          throw new KnowledgeInvalidReferenceError(
            "Review Task Fact Revision is invalid."
          );
        }
        if (
          reviewedFact.factRecord.directAttributeDefinition.valueType !==
            "STRUCTURED_JSON" &&
          (paths.length !== 1 || paths[0] !== "/")
        ) {
          throw new KnowledgeValidationError(
            "Non-structured Fact review decisions must use the root path /."
          );
        }
      }
      const updated = await transaction.reviewTask.updateMany({
        where: { id: taskId, organizationId: tenant.organizationId, rowVersion: expectedVersion },
        data: { status, rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(updated.count);
      const decisionNo = await transaction.reviewDecision.count({
        where: { organizationId: tenant.organizationId, reviewTaskId: taskId }
      });
      await transaction.reviewDecision.create({
        data: {
          id: randomUUID(),
          organizationId: tenant.organizationId,
          reviewTaskId: taskId,
          decisionNo: decisionNo + 1,
          decision: input.decision,
          reason: input.reason.normalize("NFKC").trim(),
          fieldPaths: paths,
          decidedBy: reviewer.id
        }
      });
      if (
        input.decision === "REJECT" ||
        input.decision === "REQUEST_CHANGES"
      ) {
        if (task.subjectType === "FACT_REVISION") {
          const rejected = await transaction.factRevision.updateMany({
            where: {
              id: task.subjectId,
              organizationId: tenant.organizationId,
              status: "PENDING_REVIEW"
            },
            data: { status: "REJECTED", rowVersion: { increment: 1 } }
          });
          assertExpectedAggregateVersion(rejected.count);
          await transaction.outboxEvent.create({
            data: {
              id: randomUUID(),
              organizationId: tenant.organizationId,
              source: "/omnicommerce/knowledge",
              eventType: "knowledge.fact.rejected.v1",
              subject: `fact-revision/${task.subjectId}`,
              aggregateType: "fact_revision",
              aggregateId: task.subjectId,
              aggregateVersion: version,
              payload: {
                revisionId: task.subjectId,
                aggregateVersion: version,
                status: "REJECTED",
                impactDomains: ["FACT"]
              },
              classification: "CONFIDENTIAL",
              correlationId: tenant.correlationId,
              causationId: tenant.causationId ?? null
            }
          });
        } else {
          const rejected = await transaction.evidenceRevision.updateMany({
            where: {
              id: task.subjectId,
              organizationId: tenant.organizationId,
              status: "PENDING_REVIEW"
            },
            data: { status: "REJECTED", rowVersion: { increment: 1 } }
          });
          assertExpectedAggregateVersion(rejected.count);
        }
      }
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function changeDataQualityIssueStatus(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  id: string,
  expectedVersion: number,
  status: "ACKNOWLEDGED" | "RESOLVED",
  input?: ResolveDataQualityIssueInput
): Promise<KnowledgeCommandResponse> {
  if (status === "RESOLVED" && input === undefined) {
    throw new KnowledgeValidationError("Resolution reason is required.");
  }
  const version = expectedVersion + 1;
  const response = commandResponse(tenant, id, "data_quality_issue", version, status);
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: `governance.data_quality.${status.toLowerCase()}`,
    idempotencyKey: key,
    request: { id, expectedVersion, status, ...input },
    responseStatus: 200,
    audit: {
      action: `governance.data_quality.${status.toLowerCase()}`,
      resourceType: "data_quality_issue",
      resourceId: id,
      summary: { status }
    },
    revision: {
      entityType: "data_quality_issue",
      entityId: id,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ id, status }),
      changeSummary: { operation: status, status }
    },
    event: {
      source: "/omnicommerce/governance",
      type: status === "RESOLVED"
        ? "governance.data_quality.issue_resolved.v1"
        : "governance.data_quality.issue_acknowledged.v1",
      subject: `data-quality-issue/${id}`,
      aggregateType: "data_quality_issue",
      aggregateId: id,
      aggregateVersion: version,
      classification: "INTERNAL",
      payload: { id, aggregateVersion: version, status, impactDomains: ["GOVERNANCE"] }
    },
    execute: async (transaction) => {
      const actor = await activeActorMember(transaction, tenant);
      const result = await transaction.dataQualityIssue.updateMany({
        where: {
          id,
          organizationId: tenant.organizationId,
          rowVersion: expectedVersion,
          status: status === "ACKNOWLEDGED" ? "OPEN" : { in: ["OPEN", "ACKNOWLEDGED"] }
        },
        data: {
          status,
          rowVersion: { increment: 1 },
          ...(status === "ACKNOWLEDGED"
            ? {
                acknowledgedAt: new Date(),
                acknowledgedByMemberId: actor.id
              }
            : {
                resolvedAt: new Date(),
                resolvedByMemberId: actor.id,
                resolutionReason: input!.reason.normalize("NFKC").trim()
              })
        }
      });
      assertExpectedAggregateVersion(result.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

export async function resolveFactConflict(
  prisma: PrismaClient,
  tenant: TenantContext,
  key: string,
  factId: string,
  expectedVersion: number,
  input: ResolveFactConflictInput
): Promise<KnowledgeCommandResponse> {
  const snapshot = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.factRecord.findFirst({
      where: { id: factId, organizationId: tenant.organizationId },
      select: { currentRevisionId: true }
    })
  );
  if (snapshot?.currentRevisionId === null || snapshot?.currentRevisionId === undefined) {
    throw new KnowledgeNotFoundError("Fact");
  }
  const version = expectedVersion + 1;
  const responseStatus =
    input.resolution === "REJECT_CANDIDATE" ? "REJECTED" : "VERIFIED";
  const responseRevisionId =
    input.resolution === "SUPERSEDE_WITH_CANDIDATE"
      ? input.candidateRevisionId
      : input.resolution === "KEEP_CURRENT"
        ? snapshot.currentRevisionId
        : input.candidateRevisionId;
  const response = commandResponse(
    tenant,
    factId,
    "fact_record",
    version,
    responseStatus,
    responseRevisionId
  );
  return executeIdempotentKernelCommand(prisma, {
    tenant,
    scope: "knowledge.fact.conflict.resolve",
    idempotencyKey: key,
    request: { factId, expectedVersion, ...input },
    responseStatus: 200,
    audit: {
      action: "knowledge.fact.conflict_resolved",
      resourceType: "fact_record",
      resourceId: factId,
      summary: {
        resolution: input.resolution,
        candidateRevisionId: input.candidateRevisionId,
        reviewTaskId: input.reviewTaskId,
        issueId: input.issueId
      }
    },
    revision: {
      entityType: "fact_record",
      entityId: factId,
      entityVersion: version,
      payloadHash: canonicalJsonHash({ factId, candidateRevisionId: input.candidateRevisionId, resolution: input.resolution }),
      changeSummary: { operation: "CONFLICT_RESOLUTION", resolution: input.resolution }
    },
    event: {
      source: "/omnicommerce/knowledge",
      type:
        input.resolution === "SUPERSEDE_WITH_CANDIDATE"
          ? "knowledge.fact.verified.v1"
          : input.resolution === "REJECT_CANDIDATE"
            ? "knowledge.fact.rejected.v1"
            : "knowledge.fact.conflict_resolved.v1",
      subject: `fact-record/${factId}`,
      aggregateType: "fact_record",
      aggregateId: factId,
      aggregateVersion: version,
      classification: "CONFIDENTIAL",
      payload: {
        id: factId,
        revisionId: responseRevisionId,
        candidateRevisionId: input.candidateRevisionId,
        candidateStatus:
          input.resolution === "SUPERSEDE_WITH_CANDIDATE"
            ? "VERIFIED"
            : "REJECTED",
        aggregateVersion: version,
        resolution: input.resolution,
        impactDomains: ["FACT"]
      }
    },
    execute: async (transaction) => {
      await transaction.$queryRaw`
        SELECT "id"
        FROM "knowledge_fact_record"
        WHERE "organization_id" = ${tenant.organizationId}::uuid
          AND "id" = ${factId}::uuid
        FOR UPDATE
      `;
      const record = await transaction.factRecord.findFirst({
        where: {
          id: factId,
          organizationId: tenant.organizationId,
          rowVersion: expectedVersion
        },
        include: {
          currentRevision: true,
          revisions: {
            where: { status: "VERIFIED" },
            orderBy: { revisionNo: "desc" },
            take: 1
          }
        }
      });
      const candidate = await transaction.factRevision.findFirst({
        where: {
          id: input.candidateRevisionId,
          factRecordId: factId,
          organizationId: tenant.organizationId,
          status: "CONFLICTED"
        }
      });
      if (record === null || candidate === null) {
        throw new KnowledgeInvalidReferenceError("Conflicted candidate does not belong to the Fact.");
      }
      const reviewer = await activeActorMember(transaction, tenant);
      const task = await lockReviewTask(
        transaction,
        tenant,
        {
          reviewTaskId: input.reviewTaskId,
          reviewTaskVersion: input.reviewTaskVersion,
          reason: input.reason
        },
        "FACT_REVISION",
        candidate.id
      );
      await transaction.$queryRaw`
        SELECT "id"
        FROM "governance_data_quality_issue"
        WHERE "organization_id" = ${tenant.organizationId}::uuid
          AND "id" = ${input.issueId}::uuid
        FOR UPDATE
      `;
      const issue = await transaction.dataQualityIssue.findFirst({
        where: {
          id: input.issueId,
          organizationId: tenant.organizationId,
          subjectType: "FACT_RECORD",
          subjectId: factId,
          code: { in: ["FACT_VALUE_CONFLICT", "CONTRADICTORY_EVIDENCE"] },
          status: { in: [...ACTIVE_ISSUE_STATUSES] },
          rowVersion: input.issueVersion
        }
      });
      if (issue === null) throw new OptimisticConcurrencyError();
      const updated = await transaction.factRecord.updateMany({
        where: { id: factId, organizationId: tenant.organizationId, rowVersion: expectedVersion },
        data: { rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(updated.count);
      const previousVerified = record.revisions[0];
      if (previousVerified === undefined) {
        throw new KnowledgeStateConflictError(
          "A conflict resolution requires the current verified revision."
        );
      }
      if (input.resolution === "SUPERSEDE_WITH_CANDIDATE") {
        await transaction.factRevision.update({
          where: { id: previousVerified.id },
          data: { status: "SUPERSEDED", rowVersion: { increment: 1 } }
        });
        await transaction.factRevision.update({
          where: { id: candidate.id },
          data: { status: "VERIFIED", verifiedAt: new Date(), rowVersion: { increment: 1 } }
        });
        await transaction.factRecord.update({
          where: { id: factId },
          data: { currentRevisionId: candidate.id }
        });
      } else if (input.resolution === "REJECT_CANDIDATE") {
        await transaction.factRevision.update({
          where: { id: candidate.id },
          data: { status: "REJECTED", rowVersion: { increment: 1 } }
        });
      } else {
        await transaction.factRevision.update({
          where: { id: candidate.id },
          data: { status: "REJECTED", rowVersion: { increment: 1 } }
        });
      }
      const taskUpdated = await transaction.reviewTask.updateMany({
        where: { id: task.id, rowVersion: input.reviewTaskVersion },
        data: { status: "DECIDED", rowVersion: { increment: 1 } }
      });
      assertExpectedAggregateVersion(taskUpdated.count);
      await appendFinalReviewDecision(
        transaction,
        tenant,
        task,
        reviewer.id,
        input.resolution === "SUPERSEDE_WITH_CANDIDATE"
          ? "APPROVE"
          : "REJECT",
        input.reason
      );
      const issueUpdated = await transaction.dataQualityIssue.updateMany({
        where: { id: issue.id, rowVersion: input.issueVersion },
        data: {
          status: "RESOLVED",
          resolvedAt: new Date(),
          resolvedByMemberId: reviewer.id,
          resolutionReason: input.reason.normalize("NFKC").trim(),
          rowVersion: { increment: 1 }
        }
      });
      assertExpectedAggregateVersion(issueUpdated.count);
      return asJson(response) as Prisma.JsonObject;
    }
  }) as unknown as Promise<KnowledgeCommandResponse>;
}

interface FactView {
  id: string;
  subjectType: string;
  subjectId: string;
  attributeDefinitionId: string;
  attributeKey: string;
  valueType: string;
  currentRevisionId: string | null;
  currentStatus: string | null;
  version: number;
  revisions: Array<{
    id: string;
    revisionNo: number;
    status: string;
    valueType: string;
    valueHash: string;
    validFrom: string | null;
    validUntil: string | null;
    version: number;
  }>;
}

interface EvidenceView {
  id: string;
  code: string;
  evidenceType: string;
  currentRevisionId: string | null;
  version: number;
  revisions: Array<{
    id: string;
    revisionNo: number;
    scope: string;
    scopeSubjectId: string | null;
    status: string;
    validUntil: string | null;
    documentLinks: Array<{
      id: string;
      documentVersionId: string;
      sourceAnchorId: string;
    }>;
    version: number;
  }>;
}

export async function getFact(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<FactView> {
  const fact = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.factRecord.findFirst({
      where: { id, organizationId: tenant.organizationId },
      include: {
        directAttributeDefinition: { select: { key: true, valueType: true } },
        currentRevision: { include: { evidenceLinks: true } },
        revisions: { orderBy: { revisionNo: "desc" } }
      }
    })
  );
  if (fact === null) throw new KnowledgeNotFoundError("Fact");
  return {
    id: fact.id,
    subjectType: fact.subjectType,
    subjectId: fact.subjectId,
    attributeDefinitionId: fact.attributeDefinitionId,
    attributeKey: fact.directAttributeDefinition.key,
    valueType: fact.directAttributeDefinition.valueType,
    currentRevisionId: fact.currentRevisionId,
    currentStatus: fact.currentRevision?.status ?? null,
    version: fact.rowVersion,
    revisions: fact.revisions.map((revision) => ({
      id: revision.id,
      revisionNo: revision.revisionNo,
      status: revision.status,
      valueType: revision.valueType,
      valueHash: revision.valueHash,
      validFrom: revision.validFrom?.toISOString() ?? null,
      validUntil: revision.validUntil?.toISOString() ?? null,
      version: revision.rowVersion
    }))
  };
}

export async function getEvidence(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<EvidenceView> {
  const evidence = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.evidence.findFirst({
      where: { id, organizationId: tenant.organizationId },
      include: {
        revisions: {
          orderBy: { revisionNo: "desc" },
          include: { documentLinks: true }
        }
      }
    })
  );
  if (evidence === null) throw new KnowledgeNotFoundError("Evidence");
  return {
    id: evidence.id,
    code: evidence.code,
    evidenceType: evidence.evidenceType,
    currentRevisionId: evidence.currentRevisionId,
    version: evidence.rowVersion,
    revisions: evidence.revisions.map((revision) => ({
      id: revision.id,
      revisionNo: revision.revisionNo,
      scope: revision.scope,
      scopeSubjectId: revision.scopeSubjectId,
      status: revision.status,
      validUntil: revision.validUntil?.toISOString() ?? null,
      documentLinks: revision.documentLinks.map((link) => ({
        id: link.id,
        documentVersionId: link.documentVersionId,
        sourceAnchorId: link.sourceAnchorId
      })),
      version: revision.rowVersion
    }))
  };
}

export function listReviewTasks(
  prisma: PrismaClient,
  tenant: TenantContext
): Promise<
  Array<
    Pick<
      ReviewTask,
      | "id"
      | "subjectType"
      | "subjectId"
      | "status"
      | "assigneeMemberId"
      | "dueAt"
      | "rowVersion"
    >
  >
> {
  return withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.reviewTask.findMany({
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        subjectType: true,
        subjectId: true,
        status: true,
        assigneeMemberId: true,
        dueAt: true,
        rowVersion: true
      }
    })
  );
}

export async function getReviewTask(
  prisma: PrismaClient,
  tenant: TenantContext,
  id: string
): Promise<
  Prisma.ReviewTaskGetPayload<{
    include: { decisions: true };
  }>
> {
  const task = await withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.reviewTask.findFirst({
      where: { id, organizationId: tenant.organizationId },
      include: { decisions: { orderBy: { decisionNo: "asc" } } }
    })
  );
  if (task === null) throw new KnowledgeNotFoundError("Review Task");
  return task;
}

export function listDataQualityIssues(
  prisma: PrismaClient,
  tenant: TenantContext
): Promise<DataQualityIssue[]> {
  return withTenantTransaction(prisma, tenant, (transaction) =>
    transaction.dataQualityIssue.findMany({
      orderBy: [{ severity: "desc" }, { createdAt: "desc" }]
    })
  );
}

export { OptimisticConcurrencyError };
