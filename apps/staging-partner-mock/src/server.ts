import { createHash, timingSafeEqual } from "node:crypto";
import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";

import { hasBearer } from "./auth.js";
import type { PartnerMockConfig } from "./config.js";
import {
  PARTNER_SCENARIOS,
  ScenarioAssignmentConflictError,
  ScenarioStore,
  type PartnerScenario,
  type SafePartnerReceipt
} from "./scenario-store.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
const SHA256_PATTERN = /^[0-9a-f]{64}$/u;
const MACHINE_KEY_PATTERN = /^[a-z][a-z0-9._-]{0,99}$/u;

function isPartnerScenario(value: unknown): value is PartnerScenario {
  return typeof value === "string" && PARTNER_SCENARIOS.some((candidate) => candidate === value);
}

class RequestProblem extends Error {
  constructor(readonly statusCode: number, readonly code: string, message: string) {
    super(message);
    this.name = "RequestProblem";
  }
}

function writeJson(response: ServerResponse, statusCode: number, body: unknown): void {
  const bytes = Buffer.from(JSON.stringify(body), "utf8");
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "content-length": String(bytes.byteLength),
    "cache-control": "no-store",
    "x-content-type-options": "nosniff"
  });
  response.end(bytes);
}

function unauthorized(response: ServerResponse): void {
  writeJson(response, 401, { code: "UNAUTHORIZED", message: "A valid bearer credential is required." });
}

function exactSingleExecutionBearerProbe(request: IncomingMessage, expected: string): boolean {
  const values: string[] = [];
  for (let index = 0; index < request.rawHeaders.length; index += 2) {
    if (request.rawHeaders[index]?.toLowerCase() === "authorization") values.push(request.rawHeaders[index + 1] ?? "");
  }
  const value = values[0];
  if (values.length !== 1 || value === undefined || !value.startsWith("Bearer ")) return false;
  const supplied = value.slice("Bearer ".length);
  if (supplied.length === 0) return false;
  const suppliedBytes = Buffer.from(supplied, "utf8");
  const expectedBytes = Buffer.from(expected, "utf8");
  return suppliedBytes.byteLength === expectedBytes.byteLength && timingSafeEqual(suppliedBytes, expectedBytes);
}

function executionBearerProbe(
  request: IncomingMessage,
  response: ServerResponse,
  config: PartnerMockConfig,
  url: URL
): boolean {
  if (request.method !== "GET" || url.pathname !== "/__auth/execution-bearer") return false;
  if (!exactSingleExecutionBearerProbe(request, config.executionBearer)) {
    unauthorized(response);
    return true;
  }
  response.writeHead(204, { "cache-control": "no-store", "content-length": "0" });
  response.end();
  return true;
}

async function readBody(request: IncomingMessage, maximumBytes: number): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let bytes = 0;
  for await (const chunk of request) {
    const buffer = Buffer.from(chunk as Uint8Array);
    bytes += buffer.byteLength;
    if (bytes > maximumBytes) {
      throw new RequestProblem(413, "REQUEST_TOO_LARGE", "The request exceeds the staging harness limit.");
    }
    chunks.push(buffer);
  }
  return Buffer.concat(chunks, bytes);
}

function parseJsonObject(body: Buffer): Record<string, unknown> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(body.toString("utf8"));
  } catch {
    throw new RequestProblem(400, "INVALID_JSON", "The request body must be valid JSON.");
  }
  if (parsed === null || Array.isArray(parsed) || typeof parsed !== "object") {
    throw new RequestProblem(400, "INVALID_JSON_OBJECT", "The request body must be a JSON object.");
  }
  return parsed as Record<string, unknown>;
}

function exactKeys(value: Record<string, unknown>, expected: readonly string[]): boolean {
  const actual = Object.keys(value).sort();
  return actual.length === expected.length && actual.every((key, index) => key === [...expected].sort()[index]);
}

function validateManifest(parsed: Record<string, unknown>): void {
  if (!exactKeys(parsed, ["dispatch", "executionKey", "lines"])) {
    throw new RequestProblem(422, "INVALID_MANIFEST", "commerce.dispatch.manifest.v1 has unexpected top-level fields.");
  }
  const dispatch = parsed.dispatch;
  const lines = parsed.lines;
  if (dispatch === null || Array.isArray(dispatch) || typeof dispatch !== "object" || !Array.isArray(lines)) {
    throw new RequestProblem(422, "INVALID_MANIFEST", "commerce.dispatch.manifest.v1 fields are required.");
  }
  const record = dispatch as Record<string, unknown>;
  const dispatchKeys = ["adapterRequestId", "contentHash", "dispatchKey", "id", "manifestHash", "operationKey", "orderId", "targetKey", "version"] as const;
  if (
    !exactKeys(record, dispatchKeys) ||
    typeof record.id !== "string" || !UUID_PATTERN.test(record.id) ||
    typeof record.version !== "number" || !Number.isInteger(record.version) || record.version < 1 ||
    typeof record.contentHash !== "string" || !SHA256_PATTERN.test(record.contentHash) ||
    typeof record.manifestHash !== "string" || !SHA256_PATTERN.test(record.manifestHash) ||
    typeof record.dispatchKey !== "string" || !MACHINE_KEY_PATTERN.test(record.dispatchKey) ||
    typeof record.operationKey !== "string" || !MACHINE_KEY_PATTERN.test(record.operationKey) ||
    typeof record.targetKey !== "string" || !MACHINE_KEY_PATTERN.test(record.targetKey) ||
    typeof record.orderId !== "string" || !UUID_PATTERN.test(record.orderId) ||
    typeof record.adapterRequestId !== "string" || !UUID_PATTERN.test(record.adapterRequestId)
  ) throw new RequestProblem(422, "INVALID_MANIFEST", "commerce.dispatch.manifest.v1 dispatch fields are invalid.");
  let previousLineNo = 0;
  for (const line of lines) {
    if (line === null || Array.isArray(line) || typeof line !== "object") throw new RequestProblem(422, "INVALID_MANIFEST", "Manifest Line is invalid.");
    const item = line as Record<string, unknown>;
    if (
      !exactKeys(item, ["dispatchLineHash", "id", "lineNo", "orderLineId"]) ||
      typeof item.id !== "string" || !UUID_PATTERN.test(item.id) ||
      typeof item.lineNo !== "number" || !Number.isInteger(item.lineNo) || item.lineNo <= previousLineNo ||
      typeof item.orderLineId !== "string" || !UUID_PATTERN.test(item.orderLineId) ||
      typeof item.dispatchLineHash !== "string" || !SHA256_PATTERN.test(item.dispatchLineHash)
    ) throw new RequestProblem(422, "INVALID_MANIFEST", "Manifest Line fields or stable order are invalid.");
    previousLineNo = item.lineNo;
  }
}

function singleHeader(request: IncomingMessage, name: string): string | null {
  const value = request.headers[name];
  return typeof value === "string" && value.length > 0 ? value : null;
}

function scenarioIntent(scenario: PartnerScenario): SafePartnerReceipt["responseIntent"] {
  if (scenario === "SUCCESS") return "HTTP_200";
  if (scenario === "CLIENT_ERROR") return "HTTP_400";
  if (scenario === "SERVER_ERROR") return "HTTP_503";
  return "NO_PROVABLE_RESPONSE";
}

function parseScenarioAssignment(
  body: Buffer,
  defaultTimeoutMs: number
): { executionKey: string; scenario: PartnerScenario; timeoutMs: number | null } {
  const parsed = parseJsonObject(body);
  const executionKey = parsed.executionKey;
  const scenario = parsed.scenario;
  if (typeof executionKey !== "string" || !UUID_PATTERN.test(executionKey)) {
    throw new RequestProblem(422, "INVALID_EXECUTION_KEY", "executionKey must be a UUID.");
  }
  if (!isPartnerScenario(scenario)) {
    throw new RequestProblem(422, "INVALID_SCENARIO", "scenario is not supported.");
  }
  const requestedTimeout = parsed.timeoutMs;
  if (requestedTimeout !== undefined && (
    typeof requestedTimeout !== "number" ||
    !Number.isInteger(requestedTimeout) ||
    requestedTimeout < 100 ||
    requestedTimeout > 300_000
  )) {
    throw new RequestProblem(422, "INVALID_TIMEOUT", "timeoutMs is outside its safe range.");
  }
  return {
    executionKey,
    scenario,
    timeoutMs: scenario === "AMBIGUOUS_TIMEOUT"
      ? typeof requestedTimeout === "number" ? requestedTimeout : defaultTimeoutMs
      : null
  };
}

async function handleControl(
  request: IncomingMessage,
  response: ServerResponse,
  config: PartnerMockConfig,
  store: ScenarioStore,
  url: URL
): Promise<boolean> {
  if (!url.pathname.startsWith("/__control/")) return false;
  if (!hasBearer(request, config.adminBearer)) {
    unauthorized(response);
    return true;
  }
  if (request.method === "POST" && url.pathname === "/__control/scenarios") {
    const body = await readBody(request, 16_384);
    let assignment;
    try {
      assignment = store.assign(parseScenarioAssignment(body, config.defaultAmbiguousTimeoutMs));
    } catch (error) {
      if (error instanceof ScenarioAssignmentConflictError) {
        throw new RequestProblem(
          409,
          "SCENARIO_ASSIGNMENT_CONFLICT",
          "executionKey already has a different scenario assignment."
        );
      }
      throw error;
    }
    writeJson(response, 200, { data: assignment });
    return true;
  }
  if (request.method === "GET" && url.pathname === "/__control/scenarios") {
    const executionKey = url.searchParams.get("executionKey");
    if (executionKey === null || !UUID_PATTERN.test(executionKey)) {
      throw new RequestProblem(422, "INVALID_EXECUTION_KEY", "executionKey must be a UUID.");
    }
    const assignment = store.assignmentFor(executionKey);
    writeJson(response, 200, {
      data: {
        executionKey,
        assigned: assignment !== null,
        scenario: assignment?.scenario ?? null
      }
    });
    return true;
  }
  if (request.method === "GET" && url.pathname === "/__control/receipts") {
    const executionKey = url.searchParams.get("executionKey");
    if (executionKey !== null && !UUID_PATTERN.test(executionKey)) {
      throw new RequestProblem(422, "INVALID_EXECUTION_KEY", "executionKey must be a UUID.");
    }
    writeJson(response, 200, { data: store.receiptsFor(executionKey) });
    return true;
  }
  writeJson(response, 404, { code: "NOT_FOUND", message: "The control resource does not exist." });
  return true;
}

async function handleExecution(
  request: IncomingMessage,
  response: ServerResponse,
  config: PartnerMockConfig,
  store: ScenarioStore
): Promise<void> {
  if (!hasBearer(request, config.executionBearer)) {
    unauthorized(response);
    return;
  }
  const idempotencyKey = singleHeader(request, "idempotency-key");
  if (idempotencyKey === null || !UUID_PATTERN.test(idempotencyKey)) {
    throw new RequestProblem(422, "INVALID_IDEMPOTENCY_KEY", "Idempotency-Key must be a Ticket UUID.");
  }
  const body = await readBody(request, config.maxRequestBytes);
  const parsed = parseJsonObject(body);
  const executionKey = parsed.executionKey;
  if (executionKey !== idempotencyKey) {
    throw new RequestProblem(409, "EXECUTION_IDENTITY_MISMATCH", "executionKey must equal Idempotency-Key.");
  }
  validateManifest(parsed);
  const assignment = store.assignmentFor(idempotencyKey);
  if (assignment === null) {
    throw new RequestProblem(409, "SCENARIO_NOT_ASSIGNED", "No deterministic scenario is assigned to this executionKey.");
  }
  store.record({
    executionKey: idempotencyKey,
    idempotencyKey,
    receivedAt: new Date().toISOString(),
    scenario: assignment.scenario,
    requestBodySha256: createHash("sha256").update(body).digest("hex"),
    requestBytes: body.byteLength,
    responseIntent: scenarioIntent(assignment.scenario)
  });
  if (assignment.scenario === "SUCCESS") {
    const externalId = `cw005a-${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 24)}`;
    writeJson(response, 200, { externalId });
    return;
  }
  if (assignment.scenario === "CLIENT_ERROR") {
    writeJson(response, 400, { code: "CW005A_CLIENT_ERROR" });
    return;
  }
  if (assignment.scenario === "SERVER_ERROR") {
    writeJson(response, 503, { code: "CW005A_SERVER_ERROR" });
    return;
  }
  const timeoutMs = assignment.timeoutMs ?? config.defaultAmbiguousTimeoutMs;
  await new Promise<void>((resolve) => {
    const timer = setTimeout(resolve, timeoutMs);
    request.once("aborted", () => {
      clearTimeout(timer);
      resolve();
    });
    response.once("close", () => {
      clearTimeout(timer);
      resolve();
    });
  });
  if (!response.destroyed) response.destroy();
}

export function createPartnerMockServer(
  config: PartnerMockConfig,
  store: ScenarioStore
): { server: Server; store: ScenarioStore } {
  const server = createServer((request, response) => {
    void (async (): Promise<void> => {
      try {
        const url = new URL(request.url ?? "/", "http://staging-partner-mock.invalid");
        if (executionBearerProbe(request, response, config, url)) return;
        if (request.method === "GET" && url.pathname === "/healthz") {
          writeJson(response, 200, { status: "ok", service: "staging-partner-mock" });
          return;
        }
        if (request.method === "GET" && url.pathname === "/readyz") {
          store.assertAvailable();
          writeJson(response, 200, { status: "ok", service: "staging-partner-mock" });
          return;
        }
        if (await handleControl(request, response, config, store, url)) return;
        if (request.method === "POST" && url.pathname === "/v1/execute") {
          await handleExecution(request, response, config, store);
          return;
        }
        writeJson(response, 404, { code: "NOT_FOUND", message: "The resource does not exist." });
      } catch (error) {
        if (response.headersSent || response.destroyed) return;
        if (error instanceof RequestProblem) {
          writeJson(response, error.statusCode, { code: error.code, message: error.message });
          return;
        }
        writeJson(response, 500, { code: "INTERNAL_ERROR", message: "The staging harness could not process the request." });
      }
    })();
  });
  return { server, store };
}
