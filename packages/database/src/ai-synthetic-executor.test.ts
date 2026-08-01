import { describe, expect, it } from "vitest";

import {
  executeDeterministicSyntheticTask,
  SYNTHETIC_MODEL_ID
} from "./ai-synthetic-executor.js";

const context = {
  id: "00000000-0000-4000-8000-000000000001",
  type: "PRODUCT_FAMILY",
  code: "SYNTHETIC-1",
  name: "Synthetic family",
  status: "DRAFT",
  rowVersion: 1
};

describe("CW-004E-A.4 deterministic synthetic executor", () => {
  it("uses the fixed model identity", () => {
    expect(SYNTHETIC_MODEL_ID).toBe("00000000-0000-4000-8000-0000000000a4");
  });

  it("produces identical payloads and byte units for identical canonical input", () => {
    const input = {
      taskKey: "synthetic.test",
      purpose: "SYNTHETIC_TEST",
      promptHash: "a".repeat(64),
      context,
      contextSnapshotHash: "b".repeat(64)
    };
    const first = executeDeterministicSyntheticTask(input);
    const second = executeDeterministicSyntheticTask({
      ...input,
      context: { ...context }
    });
    expect(second).toEqual(first);
    expect(first.payloadHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(first.inputUnits).toBeGreaterThan(0);
    expect(first.outputUnits).toBeGreaterThan(0);
  });

  it("changes the payload hash when Context or Prompt changes", () => {
    const base = {
      taskKey: "synthetic.test",
      purpose: "SYNTHETIC_TEST",
      promptHash: "a".repeat(64),
      context,
      contextSnapshotHash: "b".repeat(64)
    };
    const baseline = executeDeterministicSyntheticTask(base);
    const changedContext = executeDeterministicSyntheticTask({
      ...base,
      context: { ...context, rowVersion: 2 },
      contextSnapshotHash: "c".repeat(64)
    });
    const changedPrompt = executeDeterministicSyntheticTask({
      ...base,
      promptHash: "d".repeat(64)
    });
    expect(changedContext.payloadHash).not.toBe(baseline.payloadHash);
    expect(changedPrompt.payloadHash).not.toBe(baseline.payloadHash);
  });

  it("never includes time, randomness, provider credentials, or external tools", () => {
    const result = executeDeterministicSyntheticTask({
      taskKey: "synthetic.test",
      purpose: "SYNTHETIC_TEST",
      promptHash: "a".repeat(64),
      context,
      contextSnapshotHash: "b".repeat(64)
    });
    const serialized = JSON.stringify(result.payload);
    expect(serialized).not.toMatch(/timestamp|credential|secret|tool|url/iu);
    expect(result.payload).toMatchObject({
      synthetic: true,
      executorType: "SYNTHETIC_STUB"
    });
  });
});
