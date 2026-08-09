import { describe, expect, it } from "vitest";

import { parseExecutionResponse, type ExecutionTransportResponse } from "./response-parser.js";

const response = (statusCode: number, body = "", contentType: string | null = "application/json"): ExecutionTransportResponse => ({ statusCode, body: Buffer.from(body), contentType, contentEncoding: null, complete: true });
describe("CW-004F-D2B response parser", () => {
  it("classifies HTTP 200 valid JSON as SUCCEEDED / REMOTE_SUCCESS", () => { expect(parseExecutionResponse("generic.reference.v1", response(200, '{"externalId":"ERP-123"}'))).toEqual({ status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS", externalReference: "ERP-123" }); });
  it("classifies HTTP 204 as SUCCEEDED / REMOTE_SUCCESS without an external reference", () => { expect(parseExecutionResponse("generic.reference.v1", response(204))).toEqual({ status: "SUCCEEDED", resultCode: "REMOTE_SUCCESS", externalReference: null }); });
  it.each([[302, "REMOTE_REDIRECT"], [400, "REMOTE_4XX"], [404, "REMOTE_4XX"], [500, "REMOTE_5XX"], [503, "REMOTE_5XX"]] as const)("classifies complete HTTP %s as FAILED / %s without retry", (statusCode, resultCode) => { expect(parseExecutionResponse("generic.reference.v1", response(statusCode))).toEqual({ status: "FAILED", resultCode, externalReference: null }); });
  it("keeps an incomplete response UNKNOWN before HTTP status classification", () => { expect(parseExecutionResponse("generic.reference.v1", { ...response(503), complete: false })).toEqual({ status: "UNKNOWN", resultCode: "RESPONSE_TRUNCATED", externalReference: null }); });
  it("keeps invalid 2xx JSON and media types UNKNOWN", () => { expect(parseExecutionResponse("generic.reference.v1", response(200, "not-json"))).toMatchObject({ status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED" }); expect(parseExecutionResponse("generic.reference.v1", response(200, "{}", "text/plain"))).toMatchObject({ status: "UNKNOWN", resultCode: "RESPONSE_PARSE_FAILED" }); });
  it("rejects an unregistered parser before network use", () => { expect(() => parseExecutionResponse("dynamic.parser", response(200, "{}"))).toThrow(/not registered/u); });
});
