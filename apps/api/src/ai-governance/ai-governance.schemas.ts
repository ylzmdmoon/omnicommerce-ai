import { z } from "zod";

const jsonObject = z.record(z.string(), z.unknown());

export const createAITaskDefinitionSchema = z
  .object({
    key: z
      .string()
      .transform((value) => value.normalize("NFKC").trim().toLowerCase())
      .pipe(
        z
          .string()
          .min(2)
          .max(64)
          .regex(/^[a-z][a-z0-9._-]{1,63}$/u)
      ),
    name: z
      .string()
      .transform((value) => value.normalize("NFKC").trim())
      .pipe(z.string().min(1).max(200)),
    inputSchema: jsonObject,
    outputSchema: jsonObject,
    riskLevel: z.enum(["LOW", "MEDIUM", "HIGH", "CRITICAL"]),
    allowedPurposes: z
      .array(
        z
          .string()
          .transform((value) => value.normalize("NFKC").trim())
          .pipe(z.string().min(1).max(100))
      )
      .min(1)
      .max(100)
      .superRefine((purposes, context) => {
        const seen = new Set<string>();
        purposes.forEach((purpose, index) => {
          if (seen.has(purpose)) {
            context.addIssue({
              code: z.ZodIssueCode.custom,
              path: [index],
              message: "Purpose values must be unique after normalization."
            });
          }
          seen.add(purpose);
        });
      })
  })
  .strict();

export const createAIPromptVersionSchema = z
  .object({
    templateContent: z.string().min(1).max(100_000),
    variableSchema: jsonObject
  })
  .strict();

export const emptyAICommandSchema = z.object({}).strict();

export const executeSyntheticAIRunSchema = z
  .object({
    promptVersionId: z.string().uuid(),
    purpose: z
      .string()
      .transform((value) => value.normalize("NFKC").trim())
      .pipe(z.string().min(1).max(100)),
    sourceType: z.enum([
      "BRAND",
      "FACILITY",
      "PRODUCT_FAMILY",
      "PRODUCT_MODEL",
      "PRODUCT_VARIANT",
      "TRADE_ITEM"
    ]),
    sourceId: z.string().uuid()
  })
  .strict();
