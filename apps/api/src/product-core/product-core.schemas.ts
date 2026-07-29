import { z } from "zod";

const uuid = z.string().uuid();
const code = z.string().trim().min(1).max(64);
const name = z.string().trim().min(1).max(200);
const jsonObject = z.record(z.string(), z.unknown());
const conditionAttribute = z.string().min(3).max(160).superRefine((value, context) => {
  const normalized = value.normalize("NFKC").trim().toLowerCase();
  if (
    !/^[a-z][a-z0-9_-]*(\.[a-z][a-z0-9_-]*)+$/u.test(normalized)
  ) {
    context.addIssue({
      code: "custom",
      message:
        "Attribute must be a valid lowercase dot-separated key after normalization."
    });
  }
});
const comparisonConditionSchema = z
  .object({
    op: z.enum(["eq", "ne", "gt", "gte", "lt", "lte"]),
    attribute: conditionAttribute,
    value: z.unknown()
  })
  .strict()
  .superRefine((value, context) => {
    if (!Object.hasOwn(value, "value")) {
      context.addIssue({
        code: "custom",
        path: ["value"],
        message: "Comparison conditions require a value."
      });
    }
  });

export const requirementConditionSchema: z.ZodType<unknown> = z.lazy(() =>
  z.union([
    z.object({
      op: z.literal("exists"),
      attribute: conditionAttribute
    }).strict(),
    comparisonConditionSchema,
    z.object({
      op: z.enum(["in", "not_in"]),
      attribute: conditionAttribute,
      values: z.array(z.unknown()).min(1).max(100)
    }).strict(),
    z.object({
      op: z.literal("not"),
      arg: requirementConditionSchema
    }).strict(),
    z.object({
      op: z.enum(["and", "or"]),
      args: z.array(requirementConditionSchema).min(1).max(20)
    }).strict()
  ])
);

export const createPartySchema = z
  .object({
    code,
    type: z.enum([
      "LEGAL_ENTITY",
      "DEPARTMENT",
      "SOLE_PROPRIETOR",
      "EXTERNAL_ORGANIZATION"
    ]),
    name
  })
  .strict();

export const createFacilitySchema = z
  .object({
    partyId: uuid,
    code,
    type: z.enum(["FACTORY", "WAREHOUSE", "LABORATORY", "OFFICE"]),
    name
  })
  .strict();

export const createBrandSchema = z
  .object({ ownerPartyId: uuid, code, name })
  .strict();
export const createProductFamilySchema = z
  .object({ code, name })
  .strict();
export const createProductDesignSchema = z
  .object({ familyId: uuid, code })
  .strict();
export const createProductDesignRevisionSchema = z
  .object({
    designId: uuid,
    revisionNo: z.number().int().positive(),
    content: jsonObject
  })
  .strict();
export const createProductModelSchema = z
  .object({ familyId: uuid, brandId: uuid, code, name })
  .strict();
export const createAttributeDefinitionSchema = z
  .object({
    key: z.string().trim().min(3).max(160),
    name,
    valueType: z.enum([
      "TEXT",
      "INTEGER",
      "DECIMAL",
      "BOOLEAN",
      "DATE",
      "DURATION",
      "ENUM",
      "MEASUREMENT",
      "RANGE",
      "LIST",
      "STRUCTURED_JSON",
      "REFERENCE"
    ]),
    jsonSchema: jsonObject,
    dataClass: z.string().min(2).max(32).optional()
  })
  .strict();
export const createProductVariantSchema = z
  .object({
    modelId: uuid,
    code,
    name,
    axes: z
      .array(
        z
          .object({
            attributeDefinitionId: uuid,
            attributeScope: z.enum(["GLOBAL", "TENANT"]),
            value: z.unknown()
          })
          .strict()
      )
      .min(1)
      .max(20)
  })
  .strict();
export const createTradeItemSchema = z
  .object({
    variantId: uuid,
    code,
    tradeLevel: z.enum(["EACH", "INNER_PACK", "CASE", "PALLET"])
  })
  .strict();
export const createExternalIdentifierSchema = z
  .object({
    namespace: z
      .string()
      .transform((value) => value.normalize("NFKC").trim().toLowerCase())
      .pipe(
        z
          .string()
          .min(2)
          .max(64)
          .regex(/^[a-z][a-z0-9._-]{1,63}$/u)
      ),
    value: z
      .string()
      .transform((value) => value.normalize("NFKC").trim())
      .pipe(z.string().min(1).max(128)),
    subjectType: z.literal("TRADE_ITEM"),
    subjectId: uuid
  })
  .strict();
export const createSchemaPackSchema = z
  .object({ key: z.string().trim().min(3).max(160), name })
  .strict();
export const createSchemaPackVersionSchema = z
  .object({
    schemaPackId: uuid,
    versionNo: z.number().int().positive(),
    schemaDocument: jsonObject
  })
  .strict();
export const createAttributeRequirementSchema = z
  .object({
    schemaPackVersionId: uuid,
    attributeDefinitionId: uuid,
    attributeScope: z.enum(["GLOBAL", "TENANT"]),
    level: z.enum([
      "REQUIRED",
      "CONDITIONAL_REQUIRED",
      "RECOMMENDED",
      "OPTIONAL",
      "PROHIBITED",
      "NOT_APPLICABLE"
    ]),
    condition: requirementConditionSchema.optional(),
    contextSignature: z.string().min(1).max(128).optional()
  })
  .strict();
