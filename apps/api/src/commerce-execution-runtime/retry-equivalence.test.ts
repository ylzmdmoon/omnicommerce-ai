import { createHash } from "node:crypto";

import { canonicalJsonString } from "@omnicommerce/database";
import { describe, expect, it } from "vitest";

import { buildExecutionRequest, type BuiltExecutionRequest } from "./request-builder.js";
import { assertRetryRequestBaseline, assertRetryRequestSemantics, RetryRequestEquivalenceError } from "./retry-equivalence.js";

const predecessorTicketId = "11111111-1111-4111-8111-111111111111";
const successorTicketId = "99999999-9999-4999-8999-999999999999";
const dispatch = {
  id: "22222222-2222-4222-8222-222222222222",
  rowVersion: 6,
  dispatchContentHash: "a".repeat(64),
  dispatchManifestHash: "b".repeat(64),
  dispatchKey: "erp-order",
  operationKey: "order.upsert",
  targetKey: "erp.primary",
  orderId: "33333333-3333-4333-8333-333333333333",
  adapterRequestId: "44444444-4444-4444-8444-444444444444"
};
const lines = [
  { id: "66666666-6666-4666-8666-666666666666", lineNo: 2, orderLineId: "88888888-8888-4888-8888-888888888888", dispatchLineHash: "d".repeat(64), status: "ACTIVE" },
  { id: "55555555-5555-4555-8555-555555555555", lineNo: 1, orderLineId: "77777777-7777-4777-8777-777777777777", dispatchLineHash: "c".repeat(64), status: "ACTIVE" }
];

function built(value: object): BuiltExecutionRequest {
  const body = Buffer.from(canonicalJsonString(value), "utf8");
  return { body, bodyHash: createHash("sha256").update(body).digest("hex"), bytes: body.byteLength };
}

function expectRetryError(run: () => void, code: RetryRequestEquivalenceError["code"]): void {
  try {
    run();
  } catch (error) {
    expect(error).toBeInstanceOf(RetryRequestEquivalenceError);
    if (!(error instanceof RetryRequestEquivalenceError)) throw error;
    expect(error.code).toBe(code);
    return;
  }
  throw new Error(`Expected ${code}`);
}

describe("CW-004F-D3B2C strict retry request equivalence", () => {
  it("freezes commerce.dispatch.manifest.v1 so different Ticket IDs affect only executionKey", () => {
    const predecessor = buildExecutionRequest("commerce.dispatch.manifest.v1", { ticket: { id: predecessorTicketId }, dispatch, lines });
    const successor = buildExecutionRequest("commerce.dispatch.manifest.v1", { ticket: { id: successorTicketId }, dispatch, lines: [...lines].reverse() });
    const predecessorBody = JSON.parse(predecessor.body.toString("utf8")) as Record<string, unknown>;
    const successorBody = JSON.parse(successor.body.toString("utf8")) as Record<string, unknown>;
    expect(predecessorBody.executionKey).toBe(predecessorTicketId);
    expect(successorBody.executionKey).toBe(successorTicketId);
    expect({ ...predecessorBody, executionKey: "<EXECUTION_KEY>" }).toEqual({ ...successorBody, executionKey: "<EXECUTION_KEY>" });
    expect(predecessor.bodyHash).not.toBe(successor.bodyHash);
    const proof = assertRetryRequestSemantics(predecessor, successor, predecessorTicketId, successorTicketId);
    expect(proof).toMatchObject({ predecessorExecutionKey: predecessorTicketId, successorExecutionKey: successorTicketId });
    expect(proof.normalizedSemanticHash).toMatch(/^[0-9a-f]{64}$/u);
  });

  it("requires the shadow hash and byte length to match the stored predecessor baseline exactly", () => {
    const shadow = buildExecutionRequest("commerce.dispatch.manifest.v1", { ticket: { id: predecessorTicketId }, dispatch, lines });
    expect(() => assertRetryRequestBaseline(shadow, shadow.bodyHash, shadow.bytes)).not.toThrow();
    expectRetryError(() => assertRetryRequestBaseline(shadow, "0".repeat(64), shadow.bytes), "RETRY_REQUEST_BASELINE_MISMATCH");
    expectRetryError(() => assertRetryRequestBaseline(shadow, shadow.bodyHash, shadow.bytes + 1), "RETRY_REQUEST_BASELINE_MISMATCH");
  });

  it("rejects every synthetic semantic difference outside executionKey", () => {
    const predecessor = built({ executionKey: predecessorTicketId, dispatch: { id: dispatch.id, version: 6 }, lines: [{ id: lines[0]!.id }] });
    const changedDispatch = built({ executionKey: successorTicketId, dispatch: { id: dispatch.id, version: 7 }, lines: [{ id: lines[0]!.id }] });
    const changedLine = built({ executionKey: successorTicketId, dispatch: { id: dispatch.id, version: 6 }, lines: [{ id: lines[1]!.id }] });
    for (const successor of [changedDispatch, changedLine]) {
      expectRetryError(() => assertRetryRequestSemantics(predecessor, successor, predecessorTicketId, successorTicketId), "RETRY_REQUEST_SEMANTIC_MISMATCH");
    }
  });
});
