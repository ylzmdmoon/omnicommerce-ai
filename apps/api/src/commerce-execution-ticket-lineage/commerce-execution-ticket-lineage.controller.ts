import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Post, Res } from "@nestjs/common";
import type { CommerceExecutionRetryAuthorizationResponse, CommerceExecutionSuccessorReleaseResponse, CommerceExecutionTicketLineageResponse, ConsumeCommerceExecutionRetryAuthorizationRequest, ReleaseCommerceExecutionSuccessorTicketRequest } from "@omnicommerce/contracts";
import { formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import { CommerceExecutionTicketLineageService } from "./commerce-execution-ticket-lineage.service.js";
import { consumeRetryAuthorizationSchema, releaseCommerceExecutionSuccessorTicketSchema } from "./commerce-execution-ticket-lineage.schemas.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function uuid(value: string): string { if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID."); return value; }
function body(value: unknown): ConsumeCommerceExecutionRetryAuthorizationRequest { const result = consumeRetryAuthorizationSchema.safeParse(value); if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; ")); return result.data; }
function releaseBody(value: unknown): ReleaseCommerceExecutionSuccessorTicketRequest { const result = releaseCommerceExecutionSuccessorTicketSchema.safeParse(value); if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; ")); return result.data; }
function versioned<T>(response: Response, version: number, value: T): T { response.setHeader("ETag", formatAggregateEtag(version)); response.setHeader("Cache-Control", "no-store"); return value; }

@Controller("api/v1")
export class CommerceExecutionTicketLineageController {
  constructor(@Inject(CommerceExecutionTicketLineageService) private readonly service: CommerceExecutionTicketLineageService) {}

  @Post("commerce-execution-retry-authorizations/:authorizationId/consume")
  @HttpCode(200)
  @RequirePermissions("commerce-execution-retry:consume")
  async consume(@Param("authorizationId") authorizationId: string, @Body() requestBody: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() authentication: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<CommerceExecutionRetryAuthorizationResponse> {
    const value = await this.service.consume(authentication.tenant, requireIdempotencyKey(key), uuid(authorizationId), requireExpectedVersion(match), body(requestBody));
    return versioned(response, value.data.version, value);
  }

  @Get("commerce-execution-tickets/:ticketId/lineage")
  @RequirePermissions("commerce-execution-retry:view")
  async lineage(@Param("ticketId") ticketId: string, @CurrentAuthentication() authentication: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<CommerceExecutionTicketLineageResponse> {
    const value = await this.service.forTicket(authentication.tenant, uuid(ticketId));
    return versioned(response, value.data.version, value);
  }

  @Post("commerce-execution-tickets/:ticketId/release")
  @HttpCode(200)
  @RequirePermissions("commerce-execution-retry:release")
  async release(@Param("ticketId") ticketId: string, @Body() requestBody: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() authentication: AuthenticationContext, @Res({ passthrough: true }) response: Response): Promise<CommerceExecutionSuccessorReleaseResponse> {
    const value = await this.service.release(authentication.tenant, requireIdempotencyKey(key), uuid(ticketId), requireExpectedVersion(match), releaseBody(requestBody));
    return versioned(response, value.data.version, value);
  }
}
