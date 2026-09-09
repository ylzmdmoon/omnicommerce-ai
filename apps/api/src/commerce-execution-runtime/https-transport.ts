import type { LookupAddress, LookupOptions } from "node:dns";
import { request } from "node:https";
import type { RequestOptions } from "node:https";

import type { ExecutionTransportResponse } from "./response-parser.js";

export interface ExecutionHttpsRequest {
  host: string;
  path: string;
  pinnedAddress: string;
  pinnedAddressFamily: 4 | 6;
  ticketId: string;
  body: Buffer;
  bearerToken: string | null;
  timeoutMs: number;
  maxResponseBytes: number;
}
export interface ExecutionHttpsTransport { send(input: ExecutionHttpsRequest): Promise<ExecutionTransportResponse> }
export type TransportErrorCode = "TRANSPORT_ERROR" | "TRANSPORT_TIMEOUT" | "REMOTE_ADDRESS_MISMATCH" | "RESPONSE_TOO_LARGE" | "UNSUPPORTED_RESPONSE_ENCODING";
export class ExecutionTransportError extends Error { constructor(readonly code: TransportErrorCode) { super("The external execution transport did not produce a trustworthy complete response."); this.name = "ExecutionTransportError"; } }

const USER_AGENT = "OmniCommerce-Execution-Runtime/1.0";
function comparableAddress(value: string): string { return value.startsWith("::ffff:") ? value.slice(7) : value; }
function firstHeader(value: string | string[] | undefined): string | null { return typeof value === "string" ? value : value?.[0] ?? null; }
type PinnedLookupCallback = (error: NodeJS.ErrnoException | null, address: string | LookupAddress[], family?: number) => void;
type Node22PinnedRequestOptions = RequestOptions & { autoSelectFamily: false };

export class NodeHttpsExecutionTransport implements ExecutionHttpsTransport {
  send(input: ExecutionHttpsRequest): Promise<ExecutionTransportResponse> {
    return new Promise((resolve, reject) => {
      let settled = false; let bodyWritten = false;
      const finish = (error: ExecutionTransportError): void => { if (settled) return; settled = true; client.destroy(); reject(error); };
      const headers: Record<string, string | number> = {
        "Content-Type": "application/json",
        Accept: "application/json",
        "Accept-Encoding": "identity",
        "Idempotency-Key": input.ticketId,
        "User-Agent": USER_AGENT,
        "Content-Length": input.body.byteLength
      };
      if (input.bearerToken !== null) headers.Authorization = `Bearer ${input.bearerToken}`;
      const requestOptions: Node22PinnedRequestOptions = {
        protocol: "https:", hostname: input.host, port: 443, path: input.path, method: "POST", headers,
        agent: false, autoSelectFamily: false, family: input.pinnedAddressFamily,
        rejectUnauthorized: true, minVersion: "TLSv1.2", servername: input.host,
        lookup: (_hostname: string, options: LookupOptions, callback: PinnedLookupCallback) => {
          if (options.all === true) {
            callback(null, [{ address: input.pinnedAddress, family: input.pinnedAddressFamily }]);
            return;
          }
          callback(null, input.pinnedAddress, input.pinnedAddressFamily);
        }
      };
      const client = request(requestOptions, (response) => {
        const encoding = firstHeader(response.headers["content-encoding"]);
        if (encoding !== null && encoding.toLowerCase() !== "identity") { response.destroy(); finish(new ExecutionTransportError("UNSUPPORTED_RESPONSE_ENCODING")); return; }
        const chunks: Buffer[] = []; let bytes = 0;
        response.on("data", (chunk: Buffer | string) => { const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk); bytes += buffer.byteLength; if (bytes > input.maxResponseBytes) { response.destroy(); finish(new ExecutionTransportError("RESPONSE_TOO_LARGE")); return; } chunks.push(buffer); });
        response.on("aborted", () => finish(new ExecutionTransportError("TRANSPORT_ERROR")));
        response.on("end", () => { if (settled) return; settled = true; resolve({ statusCode: response.statusCode ?? 0, contentType: firstHeader(response.headers["content-type"]), contentEncoding: encoding, body: Buffer.concat(chunks, bytes), complete: response.complete }); });
      });
      client.setTimeout(input.timeoutMs, () => finish(new ExecutionTransportError("TRANSPORT_TIMEOUT")));
      client.on("socket", (socket) => { socket.once("secureConnect", () => { if (settled || bodyWritten) return; const remoteAddress = socket.remoteAddress; if (remoteAddress === undefined || comparableAddress(remoteAddress) !== comparableAddress(input.pinnedAddress)) { finish(new ExecutionTransportError("REMOTE_ADDRESS_MISMATCH")); return; } bodyWritten = true; client.end(input.body); }); });
      client.on("error", () => { if (!settled) finish(new ExecutionTransportError("TRANSPORT_ERROR")); });
      client.on("close", () => { if (!settled && bodyWritten) finish(new ExecutionTransportError("TRANSPORT_ERROR")); });
    });
  }
}
