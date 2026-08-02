import { Body, Controller, Get, Headers, HttpCode, Inject, Param, Patch, Post, Query, Res } from "@nestjs/common";
import type {
  CreateExperimentLearningRequest,
  CreateExperimentRequest,
  CreateExperimentRunRequest,
  ExperimentCommandResponse,
  ExperimentLearningListResponse,
  ExperimentLearningResponse,
  ExperimentListResponse,
  ExperimentMeasurementListResponse,
  ExperimentReasonRequest,
  ExperimentResponse,
  ExperimentRunListResponse,
  ExperimentRunResponse,
  RecordExperimentMeasurementRequest,
  UpdateExperimentRequest
} from "@omnicommerce/contracts";
import { canonicalJsonHash, formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import { CurrentAuthentication, RequirePermissions } from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import { requireExpectedVersion, requireIdempotencyKey } from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import { ExperimentLearningService } from "./experiment-learning.service.js";
import {
  createExperimentLearningSchema,
  createExperimentRunSchema,
  createExperimentSchema,
  emptyExperimentCommandSchema,
  experimentPageSchema,
  experimentReasonSchema,
  recordExperimentMeasurementSchema,
  updateExperimentSchema
} from "./experiment-learning.schemas.js";

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;
function parse<T>(schema: ZodType<T>, value: unknown): T { const result = schema.safeParse(value); if (!result.success) throw validationFailed(result.error.issues.map(({ path, message }) => `${path.join(".") || "request"}: ${message}`).join("; ")); return result.data; }
function uuid(value: string): string { if (!UUID_PATTERN.test(value)) throw validationFailed("Resource id must be a UUID."); return value; }
function versioned<T>(response: Response, version: number, value: T): T { response.setHeader("ETag", formatAggregateEtag(version)); response.setHeader("Cache-Control", "no-store"); return value; }
function representation<T extends { data: unknown; meta: object }>(response: Response, value: T): T { const nextCursor = "nextCursor" in value.meta ? (value.meta as { nextCursor?: string | null }).nextCursor ?? null : null; response.setHeader("ETag", `"sha256-${canonicalJsonHash({ data: value.data, nextCursor })}"`); response.setHeader("Cache-Control", "no-store"); return value; }
function page(value: Record<string, unknown>): { limit: number; cursor?: string } { const result = parse(experimentPageSchema, value); return result.cursor === undefined ? { limit: result.limit } : { limit: result.limit, cursor: result.cursor }; }

@Controller("api/v1")
export class ExperimentLearningController {
  constructor(@Inject(ExperimentLearningService) private readonly service: ExperimentLearningService) {}

  @Post("experiments") @HttpCode(201) @RequirePermissions("experiment:manage")
  async create(@Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.create(auth.tenant, requireIdempotencyKey(key), requireExpectedVersion(match), parse(createExperimentSchema, body) as CreateExperimentRequest); return versioned(res, value.data.version, value); }

  @Get("experiments") @RequirePermissions("experiment:view")
  async list(@Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentListResponse> { return representation(res, await this.service.experiments(auth.tenant, page(query))); }

  @Get("experiments/:id") @RequirePermissions("experiment:view")
  async detail(@Param("id") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentResponse> { const value = await this.service.experiment(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }

  @Patch("experiments/:id") @HttpCode(200) @RequirePermissions("experiment:manage")
  async update(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.update(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(updateExperimentSchema, body) as UpdateExperimentRequest); return versioned(res, value.data.version, value); }

  @Post("experiments/:id/ready") @HttpCode(200) @RequirePermissions("experiment:manage")
  async ready(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { parse(emptyExperimentCommandSchema, body); const value = await this.service.ready(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("experiments/:id/start") @HttpCode(200) @RequirePermissions("experiment:manage")
  async start(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { parse(emptyExperimentCommandSchema, body); const value = await this.service.start(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("experiments/:id/complete") @HttpCode(200) @RequirePermissions("experiment:manage")
  async complete(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { parse(emptyExperimentCommandSchema, body); const value = await this.service.complete(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("experiments/:id/cancel") @HttpCode(200) @RequirePermissions("experiment:manage")
  async cancel(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.cancel(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(experimentReasonSchema, body) as ExperimentReasonRequest); return versioned(res, value.data.version, value); }

  @Post("experiments/:id/runs") @HttpCode(201) @RequirePermissions("experiment:operate")
  async createRun(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.createRun(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(createExperimentRunSchema, body) as CreateExperimentRunRequest); return versioned(res, value.data.version, value); }

  @Get("experiments/:id/runs") @RequirePermissions("experiment:view")
  async runs(@Param("id") id: string, @Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentRunListResponse> { return representation(res, await this.service.runs(auth.tenant, uuid(id), page(query))); }

  @Get("experiment-runs/:runId") @RequirePermissions("experiment:view")
  async run(@Param("runId") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentRunResponse> { const value = await this.service.runDetail(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }

  @Post("experiment-runs/:runId/start") @HttpCode(200) @RequirePermissions("experiment:operate")
  async startRun(@Param("runId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { parse(emptyExperimentCommandSchema, body); const value = await this.service.startRun(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("experiment-runs/:runId/succeed") @HttpCode(200) @RequirePermissions("experiment:operate")
  async succeedRun(@Param("runId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { parse(emptyExperimentCommandSchema, body); const value = await this.service.succeedRun(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("experiment-runs/:runId/fail") @HttpCode(200) @RequirePermissions("experiment:operate")
  async failRun(@Param("runId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.failRun(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(experimentReasonSchema, body) as ExperimentReasonRequest); return versioned(res, value.data.version, value); }

  @Post("experiment-runs/:runId/cancel") @HttpCode(200) @RequirePermissions("experiment:operate")
  async cancelRun(@Param("runId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.cancelRun(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(experimentReasonSchema, body) as ExperimentReasonRequest); return versioned(res, value.data.version, value); }

  @Post("experiment-runs/:runId/measurements") @HttpCode(201) @RequirePermissions("experiment:operate")
  async record(@Param("runId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.recordMeasurement(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(recordExperimentMeasurementSchema, body) as RecordExperimentMeasurementRequest); return versioned(res, value.data.version, value); }

  @Get("experiment-runs/:runId/measurements") @RequirePermissions("experiment:view")
  async measurements(@Param("runId") id: string, @Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentMeasurementListResponse> { return representation(res, await this.service.measurements(auth.tenant, uuid(id), page(query))); }

  @Post("experiments/:id/learnings") @HttpCode(201) @RequirePermissions("experiment:review")
  async propose(@Param("id") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.proposeLearning(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(createExperimentLearningSchema, body) as CreateExperimentLearningRequest); return versioned(res, value.data.version, value); }

  @Get("experiments/:id/learnings") @RequirePermissions("experiment:view")
  async learnings(@Param("id") id: string, @Query() query: Record<string, unknown>, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentLearningListResponse> { return representation(res, await this.service.learnings(auth.tenant, uuid(id), page(query))); }

  @Get("experiment-learnings/:learningId") @RequirePermissions("experiment:view")
  async learning(@Param("learningId") id: string, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentLearningResponse> { const value = await this.service.learning(auth.tenant, uuid(id)); return versioned(res, value.data.version, value); }

  @Post("experiment-learnings/:learningId/submit") @HttpCode(200) @RequirePermissions("experiment:review")
  async submit(@Param("learningId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { parse(emptyExperimentCommandSchema, body); const value = await this.service.submitLearning(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match)); return versioned(res, value.data.version, value); }

  @Post("experiment-learnings/:learningId/accept") @HttpCode(200) @RequirePermissions("experiment:review")
  async accept(@Param("learningId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.acceptLearning(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(experimentReasonSchema, body) as ExperimentReasonRequest); return versioned(res, value.data.version, value); }

  @Post("experiment-learnings/:learningId/reject") @HttpCode(200) @RequirePermissions("experiment:review")
  async reject(@Param("learningId") id: string, @Body() body: unknown, @Headers("idempotency-key") key: string | undefined, @Headers("if-match") match: string | undefined, @CurrentAuthentication() auth: AuthenticationContext, @Res({ passthrough: true }) res: Response): Promise<ExperimentCommandResponse> { const value = await this.service.rejectLearning(auth.tenant, requireIdempotencyKey(key), uuid(id), requireExpectedVersion(match), parse(experimentReasonSchema, body) as ExperimentReasonRequest); return versioned(res, value.data.version, value); }
}
