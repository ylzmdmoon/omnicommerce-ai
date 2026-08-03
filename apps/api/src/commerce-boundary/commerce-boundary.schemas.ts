import { z } from "zod";

const uuid = z.string().uuid();
const normalized = (min: number, max: number): z.ZodType<string> => z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(min).max(max));
const operationType = z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase()).pipe(z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/u));
const jsonObject = z.record(z.string(), z.unknown());

export const createCommerceIntentSchema = z.object({
  sourceLearningId: uuid,
  ownerMemberId: uuid,
  title: normalized(1, 200),
  description: normalized(1, 5000),
  intentType: z.enum(["PRODUCT_DISCOVERY", "SERVICE_OFFER", "CUSTOMER_ENGAGEMENT", "INTERNAL_PROCESS", "OTHER"])
}).strict();

export const createCommerceAdapterRequestSchema = z.object({
  commerceIntentId: uuid,
  adapterType: z.enum(["ERP", "CRM", "ECOMMERCE", "MES", "OTHER"]),
  operationType,
  requestSchema: jsonObject
}).strict();

export const commerceReasonSchema = z.object({ reason: normalized(1, 2000) }).strict();
export const emptyCommerceCommandSchema = z.object({}).strict();
export const commercePageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(2000).optional()
}).strict();
