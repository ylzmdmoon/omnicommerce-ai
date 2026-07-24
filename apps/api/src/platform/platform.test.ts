import { HttpException } from "@nestjs/common";
import { describe, expect, it } from "vitest";

import {
  requireExpectedVersion,
  requireIdempotencyKey
} from "./platform-headers.js";
import {
  concurrencyConflict,
  idempotencyConflict,
  operationNotFound,
  validationFailed
} from "./platform.problem.js";

function responseCode(exception: HttpException): unknown {
  const response = exception.getResponse();
  return typeof response === "object" ? Reflect.get(response, "code") : null;
}

describe("platform HTTP contracts", () => {
  it("validates safe idempotency keys", () => {
    expect(requireIdempotencyKey("product.create:fixture-1")).toBe(
      "product.create:fixture-1"
    );
    expect(() => requireIdempotencyKey(undefined)).toThrow(HttpException);
    expect(() => requireIdempotencyKey("contains whitespace")).toThrow(
      HttpException
    );
  });

  it("parses strong If-Match aggregate versions", () => {
    expect(requireExpectedVersion('"v12"')).toBe(12);
    expect(() => requireExpectedVersion('W/"v12"')).toThrow(HttpException);
  });

  it("uses stable RFC 9457 extension codes", () => {
    expect(responseCode(validationFailed("invalid"))).toBe(
      "VALIDATION_FAILED"
    );
    expect(responseCode(concurrencyConflict())).toBe(
      "CONCURRENCY_CONFLICT"
    );
    expect(responseCode(idempotencyConflict())).toBe(
      "IDEMPOTENCY_KEY_REUSED"
    );
    expect(responseCode(operationNotFound())).toBe("OPERATION_NOT_FOUND");
  });
});
