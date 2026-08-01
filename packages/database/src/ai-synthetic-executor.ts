import {
  canonicalJsonHash,
  canonicalJsonString
} from "./platform-kernel.js";

export const SYNTHETIC_MODEL_ID = "00000000-0000-4000-8000-0000000000a4";
export const SYNTHETIC_PROVIDER_KEY = "synthetic";
export const SYNTHETIC_MODEL_KEY = "deterministic-json";
export const SYNTHETIC_MODEL_VERSION = "1";

export interface SyntheticWhitelistedContext {
  id: string;
  type: string;
  code?: string;
  name?: string;
  status: string;
  rowVersion: number;
}

export interface SyntheticExecutorInput {
  taskKey: string;
  purpose: string;
  promptHash: string;
  context: SyntheticWhitelistedContext;
  contextSnapshotHash: string;
}

export interface SyntheticExecutorResult {
  payload: Record<string, unknown>;
  payloadHash: string;
  inputUnits: number;
  outputUnits: number;
}

export function executeDeterministicSyntheticTask(
  input: SyntheticExecutorInput
): SyntheticExecutorResult {
  const fingerprint = canonicalJsonHash({
    taskKey: input.taskKey,
    purpose: input.purpose,
    promptHash: input.promptHash,
    model: {
      providerKey: SYNTHETIC_PROVIDER_KEY,
      modelKey: SYNTHETIC_MODEL_KEY,
      modelVersion: SYNTHETIC_MODEL_VERSION
    },
    context: input.context,
    contextSnapshotHash: input.contextSnapshotHash
  });
  const payload = {
    synthetic: true,
    executorType: "SYNTHETIC_STUB",
    taskKey: input.taskKey,
    purpose: input.purpose,
    source: {
      type: input.context.type,
      id: input.context.id,
      version: input.context.rowVersion
    },
    trace: {
      contextHash: input.contextSnapshotHash,
      promptHash: input.promptHash,
      model: {
        providerKey: SYNTHETIC_PROVIDER_KEY,
        modelKey: SYNTHETIC_MODEL_KEY,
        modelVersion: SYNTHETIC_MODEL_VERSION
      }
    },
    result: { fingerprint }
  };
  return {
    payload,
    payloadHash: canonicalJsonHash(payload),
    inputUnits: Buffer.byteLength(canonicalJsonString(input.context), "utf8"),
    outputUnits: Buffer.byteLength(canonicalJsonString(payload), "utf8")
  };
}
