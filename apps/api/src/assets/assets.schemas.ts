import { z } from "zod";

const uuid = z.uuid();

export const prepareStorageObjectSchema = z
  .object({
    sha256: z.string().regex(/^[0-9a-f]{64}$/u),
    size: z.number().int().positive().max(25 * 1024 * 1024),
    mime: z.enum([
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
      "application/pdf",
      "image/png",
      "image/jpeg"
    ])
  })
  .strict()
  .superRefine((input, context) => {
    if (
      input.mime ===
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" &&
      input.size > 5 * 1024 * 1024
    ) {
      context.addIssue({
        code: "custom",
        path: ["size"],
        message: "Excel files may not exceed 5 MiB."
      });
    }
  });

export const createDigitalAssetSchema = z
  .object({
    code: z.string().min(1).max(64),
    assetType: z.enum(["FILE", "IMAGE", "DOCUMENT", "IMPORT"])
  })
  .strict();

export const createAssetVersionSchema = z
  .object({
    storageObjectId: uuid,
    versionNo: z.number().int().positive()
  })
  .strict();

export const createAssetSubjectLinkSchema = z
  .object({
    subjectType: z.enum([
      "PARTY",
      "BRAND",
      "PRODUCT_FAMILY",
      "PRODUCT_DESIGN",
      "PRODUCT_MODEL",
      "PRODUCT_VARIANT",
      "TRADE_ITEM"
    ]),
    subjectId: uuid,
    role: z.enum(["PRIMARY", "SUPPORTING", "SOURCE"])
  })
  .strict();

export const createDocumentSchema = z
  .object({
    code: z.string().min(1).max(64),
    documentType: z.enum(["GENERAL", "IMPORT_SOURCE"])
  })
  .strict();

export const createDocumentVersionSchema = z
  .object({
    versionNo: z.number().int().positive(),
    storageObjectId: uuid,
    title: z.string().trim().min(1).max(200).optional()
  })
  .strict();

export const createImportBatchSchema = z
  .object({
    assetVersionId: uuid,
    documentVersionId: uuid
  })
  .strict();
