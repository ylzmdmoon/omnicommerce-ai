import { z } from "zod";

const normalizedText = (minimum: number, maximum: number): z.ZodTypeAny =>
  z.string().transform((value) => value.normalize("NFKC").trim()).pipe(
    z.string().min(minimum).max(maximum)
  );

export const opportunitySupportReferenceSchema = z.object({
  sourceType: z.enum(["FACT_REVISION", "EVIDENCE_REVISION", "MARKET_OBSERVATION"]),
  sourceId: z.string().uuid(),
  sourceVersion: z.number().int().min(1),
  relation: z.enum(["SUPPORTS", "CONTRADICTS", "CONTEXT_ONLY"])
}).strict();

export const createHumanOpportunityCandidateSchema = z.object({
  marketId: z.string().uuid(),
  segmentId: z.string().uuid().nullable().optional(),
  proposedOwnerMemberId: z.string().uuid(),
  title: normalizedText(1, 200),
  hypothesisStatement: normalizedText(20, 5000),
  falsificationCriteria: normalizedText(20, 4000),
  proposedSupportLinks: z.array(opportunitySupportReferenceSchema).min(1).max(50)
}).strict().superRefine((value, context) => {
  if (!value.proposedSupportLinks.some(({ relation }) => relation === "SUPPORTS")) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["proposedSupportLinks"], message: "At least one SUPPORTS reference is required." });
  }
  const keys = value.proposedSupportLinks.map((item) => `${item.sourceType}:${item.sourceId}:${item.sourceVersion}:${item.relation}`);
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: z.ZodIssueCode.custom, path: ["proposedSupportLinks"], message: "Duplicate support references are not allowed." });
  }
});

export const createAIOpportunityCandidateSchema = z.object({
  aiOutputCandidateId: z.string().uuid()
}).strict();

export const opportunityReasonSchema = z.object({
  reason: normalizedText(1, 2000)
}).strict();

export const createOpportunityAssessmentSchema = z.object({
  potentialScore: z.number().int().min(0).max(100),
  evidenceConfidenceScore: z.number().int().min(0).max(100),
  executionRiskScore: z.number().int().min(0).max(100),
  complianceBlocked: z.boolean(),
  commercialThresholdMet: z.boolean(),
  summary: normalizedText(1, 4000)
}).strict();

export const activateOpportunityHypothesisSchema = z.object({
  assessmentId: z.string().uuid(),
  reason: normalizedText(1, 2000)
}).strict();

export const concludeOpportunityHypothesisSchema = activateOpportunityHypothesisSchema.extend({
  outcome: z.enum(["SUPPORTED", "NOT_SUPPORTED", "INCONCLUSIVE"])
}).strict();

export const emptyOpportunityCommandSchema = z.object({}).strict();

export const opportunityPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(1000).optional()
}).strict();
