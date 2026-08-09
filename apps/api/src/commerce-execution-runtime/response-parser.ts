export interface ExecutionTransportResponse { statusCode: number; contentType: string | null; contentEncoding: string | null; body: Buffer; complete: boolean }
export interface ParsedExecutionResponse { status: "SUCCEEDED" | "FAILED" | "UNKNOWN"; resultCode: string; externalReference: string | null }

export class ResponseParserError extends Error { constructor(readonly code: "UNSUPPORTED_RESPONSE_PARSER") { super("The frozen response parser is not registered."); this.name = "ResponseParserError"; } }

export function parseExecutionResponse(key: string, response: ExecutionTransportResponse): ParsedExecutionResponse {
  if (key !== "generic.reference.v1") throw new ResponseParserError("UNSUPPORTED_RESPONSE_PARSER");
  if (!response.complete) return { status: "UNKNOWN", resultCode: "RESPONSE_TRUNCATED", externalReference: null };
  if (response.statusCode >= 300 && response.statusCode < 400) return { status: "FAILED", resultCode: "REMOTE_REDIRECT", externalReference: null };
  if (response.statusCode >= 400 && response.statusCode < 500) return { status: "FAILED", resultCode: "REMOTE_4XX", externalReference: null };
  if (response.statusCode >= 500 && response.statusCode < 600) return { status: "FAILED", resultCode: "REMOTE_5XX", externalReference: null };
  if (response.statusCode < 200 || response.statusCode >= 300) return { status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED", externalReference: null };
  if (response.statusCode === 204) return { status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS", externalReference: null };
  if (response.contentType === null || !/^application\/(?:[a-z0-9.+-]*\+)?json(?:\s*;|$)/iu.test(response.contentType)) return { status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED", externalReference: null };
  let parsed: unknown; try { parsed = JSON.parse(response.body.toString("utf8")); } catch { return { status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED", externalReference: null }; }
  if (parsed === null || Array.isArray(parsed) || typeof parsed !== "object") return { status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED", externalReference: null };
  const record = parsed as Record<string, unknown>; let externalReference: string | null = null;
  for (const keyName of ["externalId", "referenceId", "id", "reference"] as const) { const candidate = record[keyName]; if (typeof candidate === "string") { if (candidate.length < 1 || candidate.length > 200) return { status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED", externalReference: null }; externalReference = candidate; break; } }
  return { status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS", externalReference };
}
