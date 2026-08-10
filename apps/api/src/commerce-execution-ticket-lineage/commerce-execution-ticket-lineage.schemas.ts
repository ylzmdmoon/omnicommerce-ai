import { z } from "zod";

export const consumeRetryAuthorizationSchema = z.object({
  consumptionReason: z.string().refine((value) => {
    const normalized = value.normalize("NFKC").trim();
    return normalized.length >= 1 && normalized.length <= 2000 && !/[\p{Cc}]/u.test(normalized);
  }, "consumptionReason must contain 1-2000 normalized characters without control characters.")
}).strict();

export const releaseCommerceExecutionSuccessorTicketSchema = z.object({
  releaseReason: z.string().refine((value) => {
    const normalized = value.normalize("NFKC").trim();
    return normalized.length >= 1 && normalized.length <= 2000 && !/[\p{Cc}]/u.test(normalized);
  }, "releaseReason must contain 1-2000 normalized characters without control characters.")
}).strict();
