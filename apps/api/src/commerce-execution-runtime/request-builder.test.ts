import { describe, expect, it } from "vitest";

import { buildExecutionRequest } from "./request-builder.js";

const input = { ticket: { id: "11111111-1111-4111-8111-111111111111" }, dispatch: { id: "22222222-2222-4222-8222-222222222222", rowVersion: 6, dispatchContentHash: "a".repeat(64), dispatchManifestHash: "b".repeat(64), dispatchKey: "erp-order", operationKey: "order.upsert", targetKey: "erp.primary", orderId: "33333333-3333-4333-8333-333333333333", adapterRequestId: "44444444-4444-4444-8444-444444444444" }, lines: [{ id: "66666666-6666-4666-8666-666666666666", lineNo: 2, orderLineId: "88888888-8888-4888-8888-888888888888", dispatchLineHash: "d".repeat(64), status: "ACTIVE" }, { id: "55555555-5555-4555-8555-555555555555", lineNo: 1, orderLineId: "77777777-7777-4777-8777-777777777777", dispatchLineHash: "c".repeat(64), status: "ACTIVE" }] };

describe("CW-004F-D2B request builder", () => {
  it("is byte-for-byte deterministic and sorts lines by lineNo", () => { const first = buildExecutionRequest("commerce.dispatch.manifest.v1", input); const second = buildExecutionRequest("commerce.dispatch.manifest.v1", { ...input, lines: [...input.lines].reverse() }); const parsed = JSON.parse(first.body.toString()) as unknown as { lines: Array<{ lineNo: number }> }; expect(first.body.equals(second.body)).toBe(true); expect(first.bodyHash).toBe(second.bodyHash); expect(parsed.lines.map((line) => line.lineNo)).toEqual([1, 2]); });
  it("changes its hash when governed input changes", () => { expect(buildExecutionRequest("commerce.dispatch.manifest.v1", input).bodyHash).not.toBe(buildExecutionRequest("commerce.dispatch.manifest.v1", { ...input, dispatch: { ...input.dispatch, rowVersion: 7 } }).bodyHash); });
  it("contains no credential or authorization material and rejects unknown builders", () => { const body = buildExecutionRequest("commerce.dispatch.manifest.v1", input).body.toString(); expect(body).not.toMatch(/credential|authorization|token|password/iu); expect(() => buildExecutionRequest("order.v1", input)).toThrow(/not registered/u); });
});
