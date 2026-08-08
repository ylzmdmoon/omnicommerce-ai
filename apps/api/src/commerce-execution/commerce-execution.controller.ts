import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type {
  CommerceExecutionProfileCommandResponse,
  CommerceExecutionProfileListResponse,
  CommerceExecutionProfileReasonRequest,
  CommerceExecutionProfileResponse,
  CreateCommerceExecutionProfileRequest,
  UpdateCommerceExecutionProfileRequest
} from "@omnicommerce/contracts";
import { canonicalJsonHash, formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey, requireIfNoneMatch } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import { CommerceExecutionService } from "./commerce-execution.service.js";
import { commerceExecutionProfilePageSchema, commerceExecutionProfileReasonSchema, createCommerceExecutionProfileSchema, emptyCommerceExecutionProfileCommandSchema, updateCommerceExecutionProfileSchema } from "./commerce-execution.schemas.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function parse<T>(schema: ZodType<T>, value: unknown): T { const result = schema.safeParse(value); if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; ")); return result.data; }
function uuid(value: string): string { if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID."); return value; }
function versioned<T>(res: Response, version: number, value: T): T { res.setHeader("ETag", formatAggregateEtag(version)); res.setHeader("Cache-Control", "no-store"); return value; }
function representation<T extends { data: unknown; meta: object }>(res: Response, value: T): T { const nextCursor = "nextCursor" in value.meta ? (value.meta as { nextCursor?: string | null }).nextCursor ?? null : null; res.setHeader("ETag", `"sha256-${canonicalJsonHash({ data: value.data, nextCursor })}"`); res.setHeader("Cache-Control", "no-store"); return value; }
function page(value: Record<string, unknown>): { limit: number; cursor?: string } { const result = parse(commerceExecutionProfilePageSchema, value); return result.cursor === undefined ? { limit: result.limit } : { limit: result.limit, cursor: result.cursor }; }

@Controller("api/v1")
export class CommerceExecutionController {
  constructor(@Inject(CommerceExecutionService) private readonly service: CommerceExecutionService) {}
  @Post("commerce-execution-profiles") @HttpCode(201) @RequirePermissions("commerce-execution-config:manage") async create(@Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-none-match") n: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { requireIfNoneMatch(n); const x = await this.service.create(a.tenant, requireIdempotencyKey(k), parse(createCommerceExecutionProfileSchema, b) as CreateCommerceExecutionProfileRequest); return versioned(r, x.data.version, x); }
  @Patch("commerce-execution-profiles/:id") @HttpCode(200) @RequirePermissions("commerce-execution-config:manage") async update(@Param("id") id: string, @Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-match") m: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { const x = await this.service.update(a.tenant, requireIdempotencyKey(k), uuid(id), requireExpectedVersion(m), parse(updateCommerceExecutionProfileSchema, b) as UpdateCommerceExecutionProfileRequest); return versioned(r, x.data.version, x); }
  @Get("commerce-execution-profiles") @RequirePermissions("commerce-execution-config:view") async profiles(@Query() q: Record<string, unknown>, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileListResponse> { return representation(r, await this.service.profiles(a.tenant, page(q))); }
  @Get("commerce-execution-profiles/:id") @RequirePermissions("commerce-execution-config:view") async profile(@Param("id") id: string, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileResponse> { const x = await this.service.profile(a.tenant, uuid(id)); return versioned(r, x.data.version, x); }
  @Post("commerce-execution-profiles/:id/ready") @HttpCode(200) @RequirePermissions("commerce-execution-config:manage") async ready(@Param("id") id: string, @Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-match") m: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { parse(emptyCommerceExecutionProfileCommandSchema, b); const x = await this.service.ready(a.tenant, requireIdempotencyKey(k), uuid(id), requireExpectedVersion(m)); return versioned(r, x.data.version, x); }
  @Post("commerce-execution-profiles/:id/submit") @HttpCode(200) @RequirePermissions("commerce-execution-config:manage") async submit(@Param("id") id: string, @Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-match") m: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { parse(emptyCommerceExecutionProfileCommandSchema, b); const x = await this.service.submit(a.tenant, requireIdempotencyKey(k), uuid(id), requireExpectedVersion(m)); return versioned(r, x.data.version, x); }
  @Post("commerce-execution-profiles/:id/activate") @HttpCode(200) @RequirePermissions("commerce-execution-config:review") async activate(@Param("id") id: string, @Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-match") m: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { const x = await this.service.activate(a.tenant, requireIdempotencyKey(k), uuid(id), requireExpectedVersion(m), parse(commerceExecutionProfileReasonSchema, b) as CommerceExecutionProfileReasonRequest); return versioned(r, x.data.version, x); }
  @Post("commerce-execution-profiles/:id/reject") @HttpCode(200) @RequirePermissions("commerce-execution-config:review") async reject(@Param("id") id: string, @Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-match") m: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { const x = await this.service.reject(a.tenant, requireIdempotencyKey(k), uuid(id), requireExpectedVersion(m), parse(commerceExecutionProfileReasonSchema, b) as CommerceExecutionProfileReasonRequest); return versioned(r, x.data.version, x); }
  @Post("commerce-execution-profiles/:id/disable") @HttpCode(200) @RequirePermissions("commerce-execution-config:manage") async disable(@Param("id") id: string, @Body() b: unknown, @Headers("idempotency-key") k: string | undefined, @Headers("if-match") m: string | undefined, @CurrentAuthentication() a: AuthenticationContext, @Res({ passthrough: true }) r: Response): Promise<CommerceExecutionProfileCommandResponse> { const x = await this.service.disable(a.tenant, requireIdempotencyKey(k), uuid(id), requireExpectedVersion(m), parse(commerceExecutionProfileReasonSchema, b) as CommerceExecutionProfileReasonRequest); return versioned(r, x.data.version, x); }
}
