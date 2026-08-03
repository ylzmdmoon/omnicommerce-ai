import { z } from "zod";

const uuid = z.string().uuid();
const machineKey = z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase()).pipe(z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/u));
const currencyCode = z.string().transform((value) => value.normalize("NFKC").trim().toUpperCase()).pipe(z.string().regex(/^[A-Z]{3}$/u));
const amountMinor = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().regex(/^-?(?:0|[1-9][0-9]*)$/u)).refine((value) => { try { const parsed = BigInt(value); return parsed >= -(2n ** 63n) && parsed <= 2n ** 63n - 1n; } catch { return false; } }, "amountMinor exceeds PostgreSQL BIGINT.");
const capacityLimit = z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().regex(/^[0-9]+(?:\.[0-9]{1,6})?$/u));
const timestamp = z.string().transform((value) => value.normalize("NFKC").trim()).refine((value) => !Number.isNaN(Date.parse(value)), "Invalid ISO-8601 timestamp.");
const jsonObject = z.record(z.string(), z.unknown());
const pricingModel = z.enum(["FIXED", "TIERED", "USAGE_BASED", "QUOTE_ONLY", "INTERNAL_TRANSFER", "OTHER"]);
const capacityModel = z.enum(["FINITE", "UNLIMITED", "MANUAL_APPROVAL", "OTHER"]);

export const createPriceDefinitionSchema = z.object({
  offerId: uuid, priceKey: machineKey, pricingModel, currencyCode: currencyCode.nullable().optional(),
  amountMinor: amountMinor.nullable().optional(), billingUnitKey: machineKey.nullable().optional(),
  pricingTerms: jsonObject, validFrom: timestamp.nullable().optional(), validUntil: timestamp.nullable().optional(), ownerMemberId: uuid
}).strict();
export const updatePriceDefinitionSchema = z.object({
  priceKey: machineKey.optional(), pricingModel: pricingModel.optional(), currencyCode: currencyCode.nullable().optional(),
  amountMinor: amountMinor.nullable().optional(), billingUnitKey: machineKey.nullable().optional(), pricingTerms: jsonObject.optional(),
  validFrom: timestamp.nullable().optional(), validUntil: timestamp.nullable().optional(), ownerMemberId: uuid.optional()
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one mutable field is required." });
export const createCapacityPlanSchema = z.object({
  offerId: uuid, capacityKey: machineKey, capacityModel, capacityUnitKey: machineKey,
  capacityLimit: capacityLimit.nullable().optional(), windowStart: timestamp.nullable().optional(),
  windowEnd: timestamp.nullable().optional(), capacityTerms: jsonObject, ownerMemberId: uuid
}).strict();
export const updateCapacityPlanSchema = z.object({
  capacityKey: machineKey.optional(), capacityModel: capacityModel.optional(), capacityUnitKey: machineKey.optional(),
  capacityLimit: capacityLimit.nullable().optional(), windowStart: timestamp.nullable().optional(),
  windowEnd: timestamp.nullable().optional(), capacityTerms: jsonObject.optional(), ownerMemberId: uuid.optional()
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one mutable field is required." });
export const pricingCapacityReasonSchema = z.object({ reason: z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(1).max(2000)) }).strict();
export const emptyPricingCapacityCommandSchema = z.object({}).strict();
export const pricingCapacityPageSchema = z.object({ limit: z.coerce.number().int().min(1).max(100).default(50), cursor: z.string().min(1).max(2000).optional() }).strict();
