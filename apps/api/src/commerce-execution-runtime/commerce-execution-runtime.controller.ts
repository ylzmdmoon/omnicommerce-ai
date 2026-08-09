import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Res } from "@nestjs/common";
import type { CommerceExecutionAttemptCommandResponse, CommerceExecutionAttemptResponse } from "@omnicommerce/contracts";
import { formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import { CommerceExecutionRuntimeService } from "./commerce-execution-runtime.service.js";
import { executeOnceBodySchema } from "./commerce-execution-runtime.schemas.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function uuid(value: string): string { if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID."); return value; }
function versioned<T>(response: Response, value: { data: { version: number } } & T): T & { data: { version: number } } { response.setHeader("ETag", formatAggregateEtag(value.data.version)); response.setHeader("Cache-Control", "no-store"); return value; }

@Controller("api/v1")
export class CommerceExecutionRuntimeController {
  constructor(@Inject(CommerceExecutionRuntimeService) private readonly service: CommerceExecutionRuntimeService) {}
  @Post("commerce-execution-tickets/:id/execute-once") @HttpCode(200) @RequirePermissions("commerce-execution-runtime:execute") async executeOnce(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() authentication: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<CommerceExecutionAttemptCommandResponse> { const parsed = executeOnceBodySchema.safeParse(body); if (!parsed.success) throw validationFailed("Request body must be an empty JSON object."); return versioned(response, await this.service.executeOnce(authentication.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match))); }
  @Get("commerce-execution-attempts/:id") @RequirePermissions("commerce-execution-runtime:view") async attempt(@Param("id") id: string, @CurrentAuthentication() authentication: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<CommerceExecutionAttemptResponse> { return versioned(response, await this.service.attempt(authentication.tenant, uuid(id))); }
  @Get("commerce-execution-tickets/:id/attempt") @RequirePermissions("commerce-execution-runtime:view") async ticketAttempt(@Param("id") id: string, @CurrentAuthentication() authentication: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<CommerceExecutionAttemptResponse> { return versioned(response, await this.service.ticketAttempt(authentication.tenant, uuid(id))); }
}
