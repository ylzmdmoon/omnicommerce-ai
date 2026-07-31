import { randomUUID } from "node:crypto";

import type { FactTypedValue } from "@omnicommerce/contracts";
import { describe, expect, it } from "vitest";

import {
  factValueData,
  KnowledgeValidationError
} from "./knowledge-governance.js";

const values: FactTypedValue[] = [
  { valueType: "TEXT", textValue: "Synthetic text" },
  { valueType: "INTEGER", integerValue: "42" },
  { valueType: "DECIMAL", decimalValue: "42.125" },
  { valueType: "BOOLEAN", booleanValue: true },
  { valueType: "DATE", dateValue: "2026-07-30" },
  { valueType: "DURATION", durationSeconds: "3600" },
  { valueType: "ENUM", enumValue: "SYNTHETIC" },
  {
    valueType: "MEASUREMENT",
    measurementValue: "12.5",
    unitCode: "kg"
  },
  { valueType: "RANGE", rangeMin: "1", rangeMax: "2", unitCode: "kg" },
  { valueType: "LIST", jsonValue: ["a", "b"] },
  { valueType: "STRUCTURED_JSON", jsonValue: { synthetic: true } },
  {
    valueType: "REFERENCE",
    referenceType: "TRADE_ITEM",
    referenceId: randomUUID()
  }
];

const alternateValues: FactTypedValue[] = [
  { valueType: "TEXT", textValue: "Alternate text" },
  { valueType: "INTEGER", integerValue: "43" },
  { valueType: "DECIMAL", decimalValue: "42.126" },
  { valueType: "BOOLEAN", booleanValue: false },
  { valueType: "DATE", dateValue: "2026-07-31" },
  { valueType: "DURATION", durationSeconds: "3601" },
  { valueType: "ENUM", enumValue: "OTHER" },
  {
    valueType: "MEASUREMENT",
    measurementValue: "12.6",
    unitCode: "kg"
  },
  { valueType: "RANGE", rangeMin: "2", rangeMax: "3", unitCode: "kg" },
  { valueType: "LIST", jsonValue: ["b", "a"] },
  { valueType: "STRUCTURED_JSON", jsonValue: { other: 1, synthetic: true } },
  {
    valueType: "REFERENCE",
    referenceType: "TRADE_ITEM",
    referenceId: randomUUID()
  }
];

describe("CW-004D typed values", () => {
  it.each([...values, ...alternateValues])(
    "normalizes and hashes vector $valueType deterministically",
    (value) => {
    const first = factValueData(value);
    const second = factValueData(value);
    expect(first.valueType).toBe(value.valueType);
    expect(first.valueCanonical).toBe(second.valueCanonical);
    expect(first.valueHash).toMatch(/^[0-9a-f]{64}$/u);
    expect(first.valueHash).toBe(second.valueHash);
    }
  );

  it("canonicalizes object keys but preserves list order", () => {
    const left = factValueData({
      valueType: "STRUCTURED_JSON",
      jsonValue: { beta: 2, alpha: 1 }
    });
    const right = factValueData({
      valueType: "STRUCTURED_JSON",
      jsonValue: { alpha: 1, beta: 2 }
    });
    expect(left.valueHash).toBe(right.valueHash);
    expect(
      factValueData({ valueType: "LIST", jsonValue: ["a", "b"] }).valueHash
    ).not.toBe(
      factValueData({ valueType: "LIST", jsonValue: ["b", "a"] }).valueHash
    );
  });

  it("rejects invalid ranges, durations, dates, and empty text", () => {
    expect(() =>
      factValueData({
        valueType: "RANGE",
        rangeMin: "2",
        rangeMax: "1",
        unitCode: "KG"
      })
    ).toThrow(KnowledgeValidationError);
    expect(() =>
      factValueData({ valueType: "DURATION", durationSeconds: "-1" })
    ).toThrow(KnowledgeValidationError);
    expect(() =>
      factValueData({ valueType: "DATE", dateValue: "30-07-2026" })
    ).toThrow(KnowledgeValidationError);
    expect(() =>
      factValueData({ valueType: "TEXT", textValue: " " })
    ).toThrow(KnowledgeValidationError);
  });
});
