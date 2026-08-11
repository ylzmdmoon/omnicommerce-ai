import { createHash } from "node:crypto";

import { canonicalJsonString } from "@omnicommerce/database";

import type { BuiltExecutionRequest } from "./request-builder.js";

export type RetryRequestEquivalenceCode =
  | "RETRY_REQUEST_BASELINE_MISMATCH"
  | "RETRY_REQUEST_SEMANTIC_MISMATCH";

export interface RetryRequestSemanticProof {
  predecessorExecutionKey: string;
  successorExecutionKey: string;
  normalizedSemanticHash: string;
}

export class RetryRequestEquivalenceError extends Error {
  constructor(readonly code: RetryRequestEquivalenceCode, message: string) {
    super(message);
    this.name = "RetryRequestEquivalenceError";
  }
}

function parsedRequest(value: BuiltExecutionRequest, code: RetryRequestEquivalenceCode): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value.body.toString("utf8")) as unknown;
    if (parsed === null || typeof parsed !== "object" || Array.isArray(parsed)) throw new Error("Request root is not an object.");
    return parsed as Record<string, unknown>;
  } catch {
    throw new RetryRequestEquivalenceError(code, "The canonical retry request cannot be interpreted safely.");
  }
}

export function assertRetryRequestBaseline(
  shadow: BuiltExecutionRequest,
  storedRequestBodyHash: string,
  storedRequestBytes: number
): void {
  if (shadow.bodyHash !== storedRequestBodyHash || shadow.bytes !== storedRequestBytes) {
    throw new RetryRequestEquivalenceError(
      "RETRY_REQUEST_BASELINE_MISMATCH",
      "The predecessor request cannot be reconstructed byte-for-byte from the frozen execution source."
    );
  }
}

export function assertRetryRequestSemantics(
  predecessor: BuiltExecutionRequest,
  successor: BuiltExecutionRequest,
  predecessorTicketId: string,
  successorTicketId: string
): RetryRequestSemanticProof {
  const predecessorValue = parsedRequest(predecessor, "RETRY_REQUEST_SEMANTIC_MISMATCH");
  const successorValue = parsedRequest(successor, "RETRY_REQUEST_SEMANTIC_MISMATCH");
  if (predecessorValue.executionKey !== predecessorTicketId || successorValue.executionKey !== successorTicketId) {
    throw new RetryRequestEquivalenceError(
      "RETRY_REQUEST_SEMANTIC_MISMATCH",
      "Retry request executionKey values do not match their permanently bound Tickets."
    );
  }

  const sentinel = "<EXECUTION_KEY>";
  const predecessorNormalized = canonicalJsonString({ ...predecessorValue, executionKey: sentinel });
  const successorNormalized = canonicalJsonString({ ...successorValue, executionKey: sentinel });
  if (predecessorNormalized !== successorNormalized) {
    throw new RetryRequestEquivalenceError(
      "RETRY_REQUEST_SEMANTIC_MISMATCH",
      "The Successor request differs from its predecessor in fields other than executionKey."
    );
  }

  return {
    predecessorExecutionKey: predecessorTicketId,
    successorExecutionKey: successorTicketId,
    normalizedSemanticHash: createHash("sha256").update(predecessorNormalized, "utf8").digest("hex")
  };
}
