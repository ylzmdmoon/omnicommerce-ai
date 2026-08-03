import { z } from "zod";

const uuid = z.string().uuid();
const normalized = (min: number, max: number): z.ZodType<string> => z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(min).max(max));
const machineKey = z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase()).pipe(z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/u));
const jsonObject = z.record(z.string(), z.unknown());
const catalogItemType = z.enum(["PRODUCT", "SERVICE", "HYBRID", "INTERNAL_CAPABILITY", "OTHER"]);
const offerType = z.enum(["ONE_TIME", "SUBSCRIPTION", "USAGE_BASED", "PROJECT_BASED", "FRAMEWORK_AGREEMENT", "OTHER"]);
const fulfillmentModel = z.enum(["DIGITAL", "REMOTE_SERVICE", "ON_SITE_SERVICE", "PHYSICAL_DELIVERY", "HYBRID", "INTERNAL", "OTHER"]);

export const createCommercialCatalogItemSchema = z.object({
  sourceIntentId: uuid,
  sourceAdapterRequestId: uuid.nullable().optional(),
  itemType: catalogItemType,
  classificationKey: machineKey,
  title: normalized(1, 200),
  description: normalized(20, 8000),
  specificationSchema: jsonObject,
  ownerMemberId: uuid
}).strict();

export const updateCommercialCatalogItemSchema = z.object({
  itemType: catalogItemType.optional(),
  classificationKey: machineKey.optional(),
  title: normalized(1, 200).optional(),
  description: normalized(20, 8000).optional(),
  specificationSchema: jsonObject.optional(),
  ownerMemberId: uuid.optional()
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one mutable field is required." });

export const createCommercialOfferSchema = z.object({
  catalogItemId: uuid,
  offerType,
  fulfillmentModel,
  title: normalized(1, 200),
  summary: normalized(20, 4000),
  scopeOfSupply: normalized(20, 8000),
  eligibilityCriteria: normalized(20, 4000),
  serviceLevelTerms: normalized(20, 8000),
  customerResponsibilities: normalized(20, 8000),
  providerResponsibilities: normalized(20, 8000),
  exclusions: normalized(20, 8000),
  ownerMemberId: uuid
}).strict();

export const updateCommercialOfferSchema = z.object({
  offerType: offerType.optional(),
  fulfillmentModel: fulfillmentModel.optional(),
  title: normalized(1, 200).optional(),
  summary: normalized(20, 4000).optional(),
  scopeOfSupply: normalized(20, 8000).optional(),
  eligibilityCriteria: normalized(20, 4000).optional(),
  serviceLevelTerms: normalized(20, 8000).optional(),
  customerResponsibilities: normalized(20, 8000).optional(),
  providerResponsibilities: normalized(20, 8000).optional(),
  exclusions: normalized(20, 8000).optional(),
  ownerMemberId: uuid.optional()
}).strict().refine((value) => Object.keys(value).length > 0, { message: "At least one mutable field is required." });

export const commercialReasonSchema = z.object({ reason: normalized(1, 2000) }).strict();
export const emptyCommercialCommandSchema = z.object({}).strict();
export const commercialPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(2000).optional()
}).strict();
