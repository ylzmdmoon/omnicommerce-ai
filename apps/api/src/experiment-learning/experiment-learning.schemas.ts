import { z } from "zod";

const normalized = (min: number, max: number): z.ZodType<string> => z.string().transform((value) => value.normalize("NFKC").trim()).pipe(z.string().min(min).max(max));
const uuid = z.string().uuid();
const jsonObject = z.record(z.string(), z.unknown());

export const createExperimentSchema = z.object({
  hypothesisId: uuid,
  ownerMemberId: uuid,
  title: normalized(1, 200),
  objective: normalized(20, 4000),
  method: normalized(20, 8000),
  successCriteria: normalized(20, 4000),
  failureCriteria: normalized(20, 4000),
  measurementPlan: jsonObject
}).strict();

export const updateExperimentSchema = z.object({
  ownerMemberId: uuid.optional(),
  title: normalized(1, 200).optional(),
  objective: normalized(20, 4000).optional(),
  method: normalized(20, 8000).optional(),
  successCriteria: normalized(20, 4000).optional(),
  failureCriteria: normalized(20, 4000).optional(),
  measurementPlan: jsonObject.optional()
}).strict().refine((value) => Object.keys(value).length > 0, "At least one mutable Experiment field is required.");

export const createExperimentRunSchema = z.object({
  operatorMemberId: uuid,
  executionContext: jsonObject
}).strict();

export const recordExperimentMeasurementSchema = z.object({
  metricKey: z.string().transform((value) => value.normalize("NFKC").trim().toLowerCase()).pipe(z.string().regex(/^[a-z][a-z0-9._-]{0,99}$/u)),
  metricLabel: normalized(1, 200),
  value: z.unknown().refine((value) => value !== undefined, "value is required"),
  unit: normalized(1, 100).nullable().optional(),
  observedAt: z.string().datetime({ offset: true })
}).strict();

export const createExperimentLearningSchema = z.object({
  outcome: z.enum(["SUPPORTS_HYPOTHESIS", "WEAKENS_HYPOTHESIS", "INCONCLUSIVE", "OPERATIONAL_ONLY"]),
  statement: normalized(20, 5000),
  implication: normalized(20, 5000)
}).strict();

export const experimentReasonSchema = z.object({ reason: normalized(1, 2000) }).strict();
export const emptyExperimentCommandSchema = z.object({}).strict();
export const experimentPageSchema = z.object({
  limit: z.coerce.number().int().min(1).max(100).default(50),
  cursor: z.string().min(1).max(2000).optional()
}).strict();
