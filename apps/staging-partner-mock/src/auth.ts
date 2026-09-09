import { timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

function safeEqual(left: string, right: string): boolean {
  const leftBuffer = Buffer.from(left, "utf8");
  const rightBuffer = Buffer.from(right, "utf8");
  return leftBuffer.byteLength === rightBuffer.byteLength && timingSafeEqual(leftBuffer, rightBuffer);
}

export function hasBearer(request: IncomingMessage, expected: string): boolean {
  const header = request.headers.authorization;
  if (header === undefined || Array.isArray(header) || !header.startsWith("Bearer ")) return false;
  return safeEqual(header.slice("Bearer ".length), expected);
}
