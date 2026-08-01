import {
  Body,
  Controller,
  Headers,
  HttpCode,
  Inject,
  Param,
  Post,
  Res
} from "@nestjs/common";
import type {
  AICommandResponse,
  AIOutputCandidateCommandResponse,
  ActivateAITaskDefinitionResponse,
  ApproveAIPromptVersionResponse,
  CreateAIPromptVersionRequest,
  CreateAITaskDefinitionRequest,
  ExecuteSyntheticAIRunRequest,
  ExecuteSyntheticAIRunResponse
} from "@omnicommerce/contracts";
import { formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { ZodType } from "zod";

import {
  CurrentAuthentication,
  RequirePermissions
} from "../auth/auth.decorators.js";
import type { AuthenticationContext } from "../auth/auth.types.js";
import {
  requireExpectedVersion,
  requireIdempotencyKey
} from "../platform/platform-headers.js";
import { validationFailed } from "../platform/platform.problem.js";
import {
  createAIPromptVersionSchema,
  createAITaskDefinitionSchema,
  emptyAICommandSchema,
  executeSyntheticAIRunSchema
} from "./ai-governance.schemas.js";
import { AIGovernanceService } from "./ai-governance.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

function parse<T>(schema: ZodType<T>, body: unknown): T {
  const result = schema.safeParse(body);
  if (!result.success) {
    throw validationFailed(
      result.error.issues
        .map(({ path, message }) => `${path.join(".") || "body"}: ${message}`)
        .join("; ")
    );
  }
  return result.data;
}

function requireUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw validationFailed("Resource id must be a UUID.");
  }
  return value;
}

function versioned<T extends AICommandResponse | AIOutputCandidateCommandResponse>(
  response: Response,
  value: T
): T {
  response.setHeader("ETag", formatAggregateEtag(value.data.version));
  response.setHeader("Cache-Control", "no-store");
  return value;
}

function setVersionHeaders(response: Response, version: number): void {
  response.setHeader("ETag", formatAggregateEtag(version));
  response.setHeader("Cache-Control", "no-store");
}

@Controller("api/v1/ai")
export class AIGovernanceController {
  constructor(
    @Inject(AIGovernanceService)
    private readonly aiGovernance: AIGovernanceService
  ) {}

  @Post("task-definitions")
  @HttpCode(201)
  @RequirePermissions("ai-governance:manage")
  async createTaskDefinition(
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<AICommandResponse> {
    return versioned(
      response,
      await this.aiGovernance.createTaskDefinition(
        authentication.tenant,
        requireIdempotencyKey(key),
        parse(
          createAITaskDefinitionSchema,
          body
        ) as CreateAITaskDefinitionRequest
      )
    );
  }

  @Post("task-definitions/:id/prompt-versions")
  @HttpCode(201)
  @RequirePermissions("ai-governance:manage")
  async createPromptVersion(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<AICommandResponse> {
    return versioned(
      response,
      await this.aiGovernance.createPromptVersion(
        authentication.tenant,
        requireIdempotencyKey(key),
        requireUuid(id),
        parse(createAIPromptVersionSchema, body) as CreateAIPromptVersionRequest
      )
    );
  }

  @Post("task-definitions/:id/activate")
  @HttpCode(200)
  @RequirePermissions("ai-governance:manage")
  async activateTaskDefinition(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<ActivateAITaskDefinitionResponse> {
    parse(emptyAICommandSchema, body);
    const result = await this.aiGovernance.activateTaskDefinition(
      authentication.tenant,
      requireIdempotencyKey(key),
      requireUuid(id),
      requireExpectedVersion(ifMatch)
    );
    setVersionHeaders(response, result.data.version);
    return result;
  }

  @Post("task-definitions/:taskId/prompt-versions/:promptId/approve")
  @HttpCode(200)
  @RequirePermissions("ai-governance:manage")
  async approvePromptVersion(
    @Param("taskId") taskId: string,
    @Param("promptId") promptId: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<ApproveAIPromptVersionResponse> {
    parse(emptyAICommandSchema, body);
    const result = await this.aiGovernance.approvePromptVersion(
      authentication.tenant,
      requireIdempotencyKey(key),
      requireUuid(taskId),
      requireUuid(promptId),
      requireExpectedVersion(ifMatch)
    );
    setVersionHeaders(response, result.data.version);
    return result;
  }

  @Post("task-definitions/:id/synthetic-runs")
  @HttpCode(201)
  @RequirePermissions("ai-governance:execute")
  async executeSyntheticRun(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<ExecuteSyntheticAIRunResponse> {
    const result = await this.aiGovernance.executeSyntheticRun(
      authentication.tenant,
      requireIdempotencyKey(key),
      requireUuid(id),
      parse(executeSyntheticAIRunSchema, body) as ExecuteSyntheticAIRunRequest
    );
    setVersionHeaders(response, result.data.runVersion);
    return result;
  }

  @Post("output-candidates/:id/submit")
  @HttpCode(200)
  @RequirePermissions("ai-governance:manage")
  submitCandidate(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<AIOutputCandidateCommandResponse> {
    parse(emptyAICommandSchema, body);
    return this.transition(
      response,
      authentication,
      key,
      ifMatch,
      id,
      "REVIEW_REQUIRED"
    );
  }

  @Post("output-candidates/:id/accept")
  @HttpCode(200)
  @RequirePermissions("ai-governance:review")
  acceptCandidate(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<AIOutputCandidateCommandResponse> {
    parse(emptyAICommandSchema, body);
    return this.transition(response, authentication, key, ifMatch, id, "ACCEPTED");
  }

  @Post("output-candidates/:id/reject")
  @HttpCode(200)
  @RequirePermissions("ai-governance:review")
  rejectCandidate(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<AIOutputCandidateCommandResponse> {
    parse(emptyAICommandSchema, body);
    return this.transition(response, authentication, key, ifMatch, id, "REJECTED");
  }

  @Post("output-candidates/:id/archive")
  @HttpCode(200)
  @RequirePermissions("ai-governance:review")
  archiveCandidate(
    @Param("id") id: string,
    @Body() body: unknown,
    @Headers("idempotency-key") key: string | undefined,
    @Headers("if-match") ifMatch: string | undefined,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<AIOutputCandidateCommandResponse> {
    parse(emptyAICommandSchema, body);
    return this.transition(response, authentication, key, ifMatch, id, "ARCHIVED");
  }

  private async transition(
    response: Response,
    authentication: AuthenticationContext,
    key: string | undefined,
    ifMatch: string | undefined,
    id: string,
    status: "REVIEW_REQUIRED" | "ACCEPTED" | "REJECTED" | "ARCHIVED"
  ): Promise<AIOutputCandidateCommandResponse> {
    return versioned(
      response,
      await this.aiGovernance.transitionCandidate(
        authentication.tenant,
        requireIdempotencyKey(key),
        requireUuid(id),
        status,
        requireExpectedVersion(ifMatch)
      )
    );
  }
}
