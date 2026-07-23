import { Writable } from "node:stream";

import { pino } from "pino";
import { describe, expect, it } from "vitest";

import {
  REDACTED_LOG_PATHS,
  normalizeCorrelationId,
  runWithCorrelation
} from "./index.js";

describe("observability", () => {
  it("keeps valid correlation IDs and replaces invalid values", () => {
    const valid = "5f341b98-760d-4c6d-8219-b0f66a293c5c";
    expect(normalizeCorrelationId(valid)).toBe(valid);
    expect(normalizeCorrelationId("not-an-id")).not.toBe("not-an-id");
  });

  it("redacts secrets and includes correlation ID", async () => {
    let output = "";
    const sink = new Writable({
      write(
        chunk: string | Buffer,
        _encoding: BufferEncoding,
        callback: (error?: Error | null) => void
      ): void {
        output += chunk.toString();
        callback();
      }
    });
    const logger = pino(
      {
        mixin: () => ({ correlationId: "5f341b98-760d-4c6d-8219-b0f66a293c5c" }),
        redact: { paths: [...REDACTED_LOG_PATHS], censor: "[REDACTED]" }
      },
      sink
    );

    runWithCorrelation("5f341b98-760d-4c6d-8219-b0f66a293c5c", () => {
      logger.info(
        {
          password: "do-not-log",
          accessToken: "do-not-log-access",
          refreshToken: "do-not-log-refresh",
          headers: { cookie: "do-not-log-cookie" }
        },
        "test"
      );
    });
    await new Promise<void>((resolve) => sink.end(resolve));

    expect(output).toContain("[REDACTED]");
    expect(output).not.toContain("do-not-log");
    expect(output).not.toContain("do-not-log-access");
    expect(output).not.toContain("do-not-log-refresh");
    expect(output).not.toContain("do-not-log-cookie");
    expect(output).toContain("correlationId");
  });
});
