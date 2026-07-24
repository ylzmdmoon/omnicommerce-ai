import {
  Controller,
  Get,
  Inject,
  Param,
  Res
} from "@nestjs/common";
import type { OperationStatusResponse } from "@omnicommerce/contracts";
import type { Response } from "express";

import {
  CurrentAuthentication
} from "../auth/auth.decorators.js";
import type {
  AuthenticationContext
} from "../auth/auth.types.js";
import { validationFailed } from "./platform.problem.js";
import { PlatformService } from "./platform.service.js";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/iu;

@Controller("api/v1/operations")
export class PlatformController {
  constructor(
    @Inject(PlatformService)
    private readonly platform: PlatformService
  ) {}

  @Get(":operationId")
  async operation(
    @Param("operationId") operationId: string,
    @CurrentAuthentication() authentication: AuthenticationContext,
    @Res({ passthrough: true }) response: Response
  ): Promise<OperationStatusResponse> {
    if (!UUID_PATTERN.test(operationId)) {
      throw validationFailed("operationId must be a UUID.");
    }
    const operation = await this.platform.operation(
      authentication.tenant,
      operationId
    );
    response.setHeader("ETag", operation.etag);
    response.setHeader("Cache-Control", "no-store");
    return operation.response;
  }
}
