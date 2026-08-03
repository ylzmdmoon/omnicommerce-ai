import { z } from "zod";

const uuid = z.string().uuid();
const text = (minimum: number, maximum: number): z.ZodType<string> => z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(minimum).max(maximum));
const currencyCode = z.string().transform((value) => value.normalize("NFKC").trim().toUpperCase()).pipe(z.string().regex(/^[A-Z]{3}$/u));
const positiveInteger = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().regex(/^(?:0|[1-9][0-9]*)$/u)).refine((value) => { try { const parsed = BigInt(value); return parsed > 0n && parsed <= 2n ** 63n - 1n; } catch { return false; } }, "Value exceeds the positive PostgreSQL BIGINT range.");
const positiveDecimal = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().regex(/^(?:0|[1-9][0-9]*)(?:\.[0-9]{1,6})?$/u)).refine((value) => {
  const [whole = "0", fraction = ""] = value.split(".");
  return whole.length <= 24 && /[1-9]/u.test(`${whole}${fraction}`);
}, "Value must be greater than zero and fit NUMERIC(30,6).");

export const createCommerceOrderSchema = z.object({
  customerPartyId: uuid,
  customerReference: text(1, 200).nullable().optional(),
  orderPurpose: text(20, 4000),
  currencyCode,
  ownerMemberId: uuid
}).strict();

export const updateCommerceOrderSchema = z.object({
  customerPartyId: uuid.optional(),
  customerReference: text(1, 200).nullable().optional(),
  orderPurpose: text(20, 4000).optional(),
  ownerMemberId: uuid.optional()
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one mutable field is required." });

export const addCommerceOrderLineSchema = z.object({
  priceDefinitionId: uuid,
  capacityPlanId: uuid,
  unitQuantity: positiveInteger,
  capacityQuantity: positiveDecimal
}).strict();

export const updateCommerceOrderLineSchema = z.object({
  lineExpectedVersion: z.number().int().positive(),
  priceDefinitionId: uuid.optional(),
  capacityPlanId: uuid.optional(),
  unitQuantity: positiveInteger.optional(),
  capacityQuantity: positiveDecimal.optional()
}).strict().refine((value) => Object.keys(value).some((key) => key !== "lineExpectedVersion"), { message: "At least one mutable field is required." });

export const removeCommerceOrderLineSchema = z.object({ lineExpectedVersion: z.number().int().positive() }).strict();
export const commerceOrderReasonSchema = z.object({ reason: text(1, 2000) }).strict();
export const emptyCommerceOrderCommandSchema = z.object({}).strict();
export const commerceOrderPageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(2000).optional() }).strict();
