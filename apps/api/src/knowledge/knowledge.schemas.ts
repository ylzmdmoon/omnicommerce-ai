import { z } from "zod";

const uuid = z.uuid();
const dateTime = z.iso.datetime({ offset: true });
const decimalString = z.string().regex(/^-?\d{1,16}(\.\d{1,8})?$/u);
const integerString = z.string().regex(/^-?\d+$/u);
const nonNegativeIntegerString = z.string().regex(/^\d+$/u);
const unitCode = z.string().trim().min(1).max(32);

export const factSubjectTypeSchema = z.enum([
  "PRODUCT_FAMILY",
  "PRODUCT_MODEL",
  "PRODUCT_VARIANT",
  "TRADE_ITEM",
  "FACILITY"
]);

export const evidenceScopeSchema = z.enum([
  "GENERAL",
  "FACILITY",
  "PRODUCT_FAMILY",
  "PRODUCT_MODEL",
  "PRODUCT_VARIANT",
  "TRADE_ITEM"
]);

export const factTypedValueSchema = z.discriminatedUnion("valueType", [
  z.object({ valueType: z.literal("TEXT"), textValue: z.string().trim().min(1).max(10_000) }).strict(),
  z.object({ valueType: z.literal("INTEGER"), integerValue: integerString }).strict(),
  z.object({ valueType: z.literal("DECIMAL"), decimalValue: decimalString }).strict(),
  z.object({ valueType: z.literal("BOOLEAN"), booleanValue: z.boolean() }).strict(),
  z.object({ valueType: z.literal("DATE"), dateValue: z.iso.date() }).strict(),
  z.object({ valueType: z.literal("DURATION"), durationSeconds: nonNegativeIntegerString }).strict(),
  z.object({ valueType: z.literal("ENUM"), enumValue: z.string().trim().min(1).max(200) }).strict(),
  z.object({
    valueType: z.literal("MEASUREMENT"),
    measurementValue: decimalString,
    unitCode
  }).strict(),
  z.object({
    valueType: z.literal("RANGE"),
    rangeMin: decimalString,
    rangeMax: decimalString,
    unitCode
  }).strict(),
  z.object({
    valueType: z.literal("LIST"),
    jsonValue: z.array(z.unknown()).max(1000)
  }).strict(),
  z.object({
    valueType: z.literal("STRUCTURED_JSON"),
    jsonValue: z.record(z.string(), z.unknown())
  }).strict(),
  z.object({
    valueType: z.literal("REFERENCE"),
    referenceType: z.string().trim().min(1).max(64),
    referenceId: uuid
  }).strict()
]);

const factRevisionFields = {
  value: factTypedValueSchema,
  sourceType: z.enum(["MANUAL", "IMPORT_CANDIDATE"]),
  sourceReference: z.string().trim().min(1).max(200).optional(),
  validFrom: dateTime.optional(),
  validUntil: dateTime.optional()
};

function validateValidity(
  value: {
    validFrom?: string | undefined;
    validUntil?: string | undefined;
  },
  context: z.RefinementCtx
): void {
  if (
    value.validFrom !== undefined &&
    value.validUntil !== undefined &&
    new Date(value.validUntil) < new Date(value.validFrom)
  ) {
    context.addIssue({
      code: "custom",
      path: ["validUntil"],
      message: "validUntil must not precede validFrom"
    });
  }
}

export const createFactSchema = z.object({
  subjectType: factSubjectTypeSchema,
  subjectId: uuid,
  attributeDefinitionId: uuid,
  attributeScope: z.enum(["GLOBAL", "TENANT"]),
  ...factRevisionFields
}).strict().superRefine(validateValidity);

export const createFactRevisionSchema = z
  .object(factRevisionFields)
  .strict()
  .superRefine(validateValidity);

const evidenceRevisionFields = {
  scope: evidenceScopeSchema,
  scopeSubjectId: uuid.optional(),
  summary: z.string().trim().min(1).max(2000).optional(),
  validFrom: dateTime.optional(),
  validUntil: dateTime.optional()
};

function validateEvidenceScope(
  value: {
    scope: z.infer<typeof evidenceScopeSchema>;
    scopeSubjectId?: string | undefined;
    validFrom?: string | undefined;
    validUntil?: string | undefined;
  },
  context: z.RefinementCtx
): void {
  if (value.scope === "GENERAL" && value.scopeSubjectId !== undefined) {
    context.addIssue({
      code: "custom",
      path: ["scopeSubjectId"],
      message: "GENERAL Evidence cannot specify scopeSubjectId"
    });
  }
  if (value.scope !== "GENERAL" && value.scopeSubjectId === undefined) {
    context.addIssue({
      code: "custom",
      path: ["scopeSubjectId"],
      message: "Scoped Evidence requires scopeSubjectId"
    });
  }
  validateValidity(value, context);
}

export const createEvidenceSchema = z.object({
  code: z.string().trim().min(1).max(64),
  evidenceType: z.enum([
    "DOCUMENT",
    "CERTIFICATE",
    "LAB_REPORT",
    "TEST_REPORT",
    "REGISTRATION",
    "DECLARATION",
    "OTHER"
  ]),
  ...evidenceRevisionFields
}).strict().superRefine(validateEvidenceScope);

export const createEvidenceRevisionSchema = z
  .object(evidenceRevisionFields)
  .strict()
  .superRefine(validateEvidenceScope);

export const createEvidenceDocumentLinkSchema = z.object({
  documentVersionId: uuid,
  sourceAnchorId: uuid
}).strict();

export const createFactEvidenceLinkSchema = z.object({
  evidenceRevisionId: uuid,
  relation: z.enum([
    "SUPPORTS",
    "PARTIALLY_SUPPORTS",
    "CONTRADICTS",
    "SUPERSEDES",
    "CONTEXT_ONLY"
  ])
}).strict();

export const createStewardshipAssignmentSchema = z.object({
  subjectType: z.enum(["FACT_RECORD", "EVIDENCE"]),
  subjectId: uuid,
  memberId: uuid,
  role: z.enum(["OWNER", "STEWARD", "REVIEWER"]),
  validFrom: dateTime,
  validUntil: dateTime.optional()
}).strict();

export const createReviewDecisionSchema = z.object({
  decision: z.enum(["PARTIAL_APPROVE", "APPROVE", "REJECT", "REQUEST_CHANGES"]),
  reason: z.string().trim().min(1).max(2000),
  fieldPaths: z.array(z.string().startsWith("/").max(500)).min(1).max(100).optional()
}).strict();

export const resolveFactConflictSchema = z.object({
  candidateRevisionId: uuid,
  resolution: z.enum([
    "KEEP_CURRENT",
    "SUPERSEDE_WITH_CANDIDATE",
    "REJECT_CANDIDATE"
  ]),
  reviewTaskId: uuid,
  reviewTaskVersion: z.number().int().positive(),
  issueId: uuid,
  issueVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(2000)
}).strict();

export const verifyRevisionSchema = z.object({
  reviewTaskId: uuid,
  reviewTaskVersion: z.number().int().positive(),
  reason: z.string().trim().min(1).max(2000)
}).strict();

export const resolveDataQualityIssueSchema = z.object({
  reason: z.string().trim().min(1).max(2000)
}).strict();

export const emptyCommandSchema = z.object({}).strict();
