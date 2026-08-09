import { describe, expect, it } from "vitest";
import { executeOnceBodySchema } from "./commerce-execution-runtime.schemas.js";

describe("CW-004F-D2B runtime schemas", () => { it("accepts only an empty execute-once body", () => { expect(executeOnceBodySchema.parse({})).toEqual({}); expect(executeOnceBodySchema.safeParse({ retry: true }).success).toBe(false); }); });
