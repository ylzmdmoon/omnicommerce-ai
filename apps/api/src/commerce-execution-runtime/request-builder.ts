import { createHash } from "node:crypto";

import { canonicalJsonString } from "@omnicommerce/database";

export interface DispatchManifestBuilderInput {
  ticket: { id: string };
  dispatch: { id: string; rowVersion: number; dispatchContentHash: string; dispatchManifestHash: string; dispatchKey: string; operationKey: string; targetKey: string; orderId: string; adapterRequestId: string };
  lines: Array<{ id: string; lineNo: number; orderLineId: string; dispatchLineHash: string; status: string }>;
}
export interface BuiltExecutionRequest { body: Buffer; bodyHash: string; bytes: number }

export class RequestBuilderError extends Error { constructor(readonly code: "UNSUPPORTED_REQUEST_BUILDER", message: string) { super(message); this.name = "RequestBuilderError"; } }

function manifest(input: DispatchManifestBuilderInput): object {
  return {
    executionKey: input.ticket.id,
    dispatch: {
      id: input.dispatch.id,
      version: input.dispatch.rowVersion,
      contentHash: input.dispatch.dispatchContentHash,
      manifestHash: input.dispatch.dispatchManifestHash,
      dispatchKey: input.dispatch.dispatchKey,
      operationKey: input.dispatch.operationKey,
      targetKey: input.dispatch.targetKey,
      orderId: input.dispatch.orderId,
      adapterRequestId: input.dispatch.adapterRequestId
    },
    lines: input.lines.filter((line) => line.status === "ACTIVE").sort((left, right) => left.lineNo - right.lineNo || left.id.localeCompare(right.id)).map((line) => ({ id: line.id, lineNo: line.lineNo, orderLineId: line.orderLineId, dispatchLineHash: line.dispatchLineHash }))
  };
}

export function buildExecutionRequest(key: string, input: DispatchManifestBuilderInput): BuiltExecutionRequest {
  if (key !== "commerce.dispatch.manifest.v1") throw new RequestBuilderError("UNSUPPORTED_REQUEST_BUILDER", "The frozen request builder is not registered.");
  const body = Buffer.from(canonicalJsonString(manifest(input)), "utf8");
  return { body, bodyHash: createHash("sha256").update(body).digest("hex"), bytes: body.byteLength };
}
