import { describe, expect, it } from "vitest";

import {
  createExperimentLearningSchema,
  createExperimentSchema,
  experimentReasonSchema,
  recordExperimentMeasurementSchema,
  updateExperimentSchema
} from "./experiment-learning.schemas.js";

describe("CW-004E-D Experiment HTTP schemas", () => {
  it("normalizes governed text and rejects client-owned fields", () => {
    const parsed = createExperimentSchema.parse({
      hypothesisId: "11111111-1111-4111-8111-111111111111",
      ownerMemberId: "22222222-2222-4222-8222-222222222222",
      title: "  Synthetic experiment  ",
      objective: "  Measure a synthetic opportunity outcome safely.  ",
      method: "  Execute a fully synthetic and controlled validation method.  ",
      successCriteria: "  The synthetic metric reaches its threshold.  ",
      failureCriteria: "  The synthetic metric remains below its threshold.  ",
      measurementPlan: { metric: "conversion" }
    });
    expect(parsed.title).toBe("Synthetic experiment");
    expect(createExperimentSchema.safeParse({ ...parsed, organizationId: parsed.hypothesisId }).success).toBe(false);
  });

  it("validates measurements, learnings and normalized reasons", () => {
    expect(recordExperimentMeasurementSchema.parse({ metricKey: " Conversion.Rate ", metricLabel: " Rate ", value: { value: 0.2 }, observedAt: "2026-08-02T00:00:00.000Z" }).metricKey).toBe("conversion.rate");
    expect(createExperimentLearningSchema.safeParse({ outcome: "UNKNOWN", statement: "x".repeat(20), implication: "y".repeat(20) }).success).toBe(false);
    expect(experimentReasonSchema.parse({ reason: "  reviewed  " }).reason).toBe("reviewed");
  });

  it("accepts only non-empty strict DRAFT update fields", () => {
    expect(updateExperimentSchema.parse({ title: "  Updated synthetic experiment  ", measurementPlan: { metric: "margin" } })).toEqual({ title: "Updated synthetic experiment", measurementPlan: { metric: "margin" } });
    expect(updateExperimentSchema.safeParse({}).success).toBe(false);
    expect(updateExperimentSchema.safeParse({ status: "READY" }).success).toBe(false);
  });
});
