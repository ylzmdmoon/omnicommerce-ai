import { z } from "zod";

const normalizedKey = (maximum = 64): z.ZodTypeAny =>
  z
    .string()
    .transform((value) => value.normalize("NFKC").trim().toLowerCase())
    .pipe(
      z
        .string()
        .min(2)
        .max(maximum)
        .regex(
          maximum === 64
            ? /^[a-z][a-z0-9._-]{1,63}$/u
            : /^[a-z][a-z0-9._-]{1,127}$/u
        )
    );

const normalizedText = (maximum: number): z.ZodTypeAny =>
  z
    .string()
    .transform((value) => value.normalize("NFKC").trim())
    .pipe(z.string().min(1).max(maximum));

function isValidTimeZone(value: string): boolean {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: value }).format();
    return true;
  } catch {
    return false;
  }
}

const normalizedTimeZone = z
  .string()
  .transform((value) => value.normalize("NFKC").trim())
  .pipe(
    z.string().min(1).max(100).refine(isValidTimeZone, {
      message: "timezone must be UTC or a valid IANA time zone."
    })
  );

const jsonObject = z.record(z.string(), z.unknown());
const observationContentShape = {
  segmentId: z.string().uuid().optional(),
  channelId: z.string().uuid().optional(),
  sourceType: z.enum([
    "SYNTHETIC_DATASET",
    "MANUAL_RESEARCH",
    "PUBLIC_REPORT",
    "LICENSED_DATASET",
    "OTHER"
  ]),
  sourceReference: normalizedText(1000),
  sourceSnapshotHash: z
    .string()
    .transform((value) => value.trim())
    .pipe(z.string().regex(/^[0-9a-f]{64}$/u)),
  metricKey: normalizedKey(128),
  metricValue: z
    .string()
    .regex(/^-?(?:0|[1-9][0-9]{0,15})(?:\.[0-9]{1,8})?$/u),
  unitCode: z.string().min(1).max(32).regex(/^[A-Za-z][A-Za-z0-9._/%-]{0,31}$/u),
  geographyScope: z
    .string()
    .transform((value) => value.normalize("NFKC").trim().toUpperCase())
    .pipe(z.string().regex(/^[A-Z][A-Z0-9_]{1,31}$/u)),
  geographyCode: normalizedText(64),
  method: normalizedText(2000),
  licenseType: normalizedText(128),
  allowedUsage: jsonObject.refine((value) => Object.keys(value).length > 0, {
    message: "allowedUsage must not be empty."
  }),
  observedAt: z.string().datetime({ offset: false }),
  collectedAt: z.string().datetime({ offset: false })
};

function withTimeOrder<T extends z.ZodRawShape>(shape: T): z.ZodTypeAny {
  return z.object(shape).strict().superRefine((value, context) => {
    if (
      "observedAt" in value &&
      "collectedAt" in value &&
      new Date(value.observedAt as string) > new Date(value.collectedAt as string)
    ) {
      context.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["observedAt"],
        message: "observedAt must not be later than collectedAt."
      });
    }
  });
}

export const createMarketSchema = z
  .object({
    key: normalizedKey(),
    name: normalizedText(200),
    countryId: z.string().uuid().optional(),
    currencyCode: z
      .string()
      .transform((value) => value.normalize("NFKC").trim().toUpperCase())
      .pipe(z.string().regex(/^[A-Z]{3}$/u)),
    locale: z.string().min(2).max(35).regex(/^[a-z]{2,3}(?:-[A-Za-z0-9]{2,8})*$/u),
    timezone: normalizedTimeZone
  })
  .strict();

export const createMarketSegmentSchema = z
  .object({
    key: normalizedKey(),
    name: normalizedText(200),
    segmentType: z.enum([
      "CUSTOMER",
      "USE_CASE",
      "PRICE_BAND",
      "GEOGRAPHY",
      "OTHER"
    ]),
    definition: normalizedText(4000),
    criteria: jsonObject
  })
  .strict();

export const createMarketChannelSchema = z
  .object({
    key: normalizedKey(),
    name: normalizedText(200),
    channelType: z.enum([
      "DIRECT_SALES",
      "DISTRIBUTOR",
      "RETAIL",
      "MARKETPLACE",
      "SOCIAL_COMMERCE",
      "B2B_PLATFORM",
      "OTHER"
    ])
  })
  .strict();

export const createMarketObservationSchema = withTimeOrder({
  marketId: z.string().uuid(),
  observationKey: normalizedKey(128),
  ...observationContentShape
});

export const supersedeMarketObservationSchema = withTimeOrder({
  ...observationContentShape
});

export const emptyMarketCommandSchema = z.object({}).strict();

export const marketPageSchema = z
  .object({
    limit: z.coerce.number().int().min(1).max(100).default(50),
    cursor: z.string().min(1).max(1000).optional()
  })
  .strict();
