import { z } from "zod";

const safeNormalizedText = (maximum: number): z.ZodString => z.string().min(1).max(maximum).refine((value) => !/[\p{Cc}]/u.test(value.normalize("NFKC").trim()), "Control characters are not allowed.");
const optionalExternalReference = safeNormalizedText(200).nullable().optional();

export const emptyReconciliationCommandSchema = z.object({}).strict();

export const recordReconciliationEvidenceSchema = z.object({
  sourceType: z.enum(["PARTNER_PORTAL", "PARTNER_SUPPORT", "INTERNAL_SYSTEM", "OPERATOR_OBSERVATION"]),
  observedOutcome: z.enum(["SUCCEEDED", "FAILED", "NOT_FOUND", "INDETERMINATE"]),
  observedAt: z.iso.datetime({ offset: true }),
  externalReference: optionalExternalReference,
  sourceReference: z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u).refine((value) => !/[?&=\r\n\0]/u.test(value), "Query-string delimiters and control characters are not allowed."),
  summary: safeNormalizedText(1000)
}).strict();

export const resolveReconciliationCaseSchema = z.object({
  outcome: z.enum(["SUCCEEDED", "FAILED"]),
  resolutionReason: safeNormalizedText(2000),
  resolvedExternalReference: optionalExternalReference
}).strict();
