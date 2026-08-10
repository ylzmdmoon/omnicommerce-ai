import { z } from "zod";

const safeNormalizedText = (maximum: number): z.ZodString => z.string().refine((value) => { const normalized = value.normalize("NFKC").trim(); return normalized.length >= 1 && normalized.length <= maximum && !/[\p{Cc}]/u.test(normalized); }, `Value must contain 1-${maximum} normalized characters without control characters.`);
const optionalExternalReference = safeNormalizedText(200).nullable().optional();

export const emptyRetryAuthorizationCommandSchema = z.object({}).strict();
export const recordRetryEvidenceSchema = z.object({
  sourceType: z.enum(["PARTNER_PORTAL", "PARTNER_SUPPORT", "INTERNAL_SYSTEM", "OPERATOR_OBSERVATION"]),
  safetyClaim: z.enum(["REMOTE_CONFIRMED_NOT_APPLIED", "REMOTE_CONFIRMED_APPLIED", "REMOTE_STATE_UNKNOWN"]),
  observedAt: z.iso.datetime({ offset: true }),
  externalReference: optionalExternalReference,
  sourceReference: z.string().min(1).max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:/-]{0,255}$/u).refine((value) => !/[?&=\r\n\0]/u.test(value), "Query-string delimiters and control characters are not allowed."),
  summary: safeNormalizedText(1000)
}).strict();
export const submitRetryAuthorizationSchema = z.object({ submissionReason: safeNormalizedText(1000) }).strict();
export const reviewRetryAuthorizationSchema = z.object({ decision: z.enum(["APPROVE", "REJECT"]), reviewReason: safeNormalizedText(2000) }).strict();
export const revokeRetryAuthorizationSchema = z.object({ revocationReason: safeNormalizedText(2000) }).strict();
