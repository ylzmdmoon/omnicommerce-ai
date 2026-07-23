import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Res
} from "@nestjs/common";
import type { HealthResponse } from "@omnicommerce/contracts";
import type { Response } from "express";

import { Public } from "./auth/auth.decorators.js";
import { DependencyHealthService } from "./dependency-health.service.js";

@Public()
@Controller("health")
export class HealthController {
  constructor(
    @Inject(DependencyHealthService)
    private readonly dependencyHealth: DependencyHealthService
  ) {}

  @Get("live")
  live(): HealthResponse {
    return {
      status: "ok",
      checks: { process: "ok" }
    };
  }

  @Get("ready")
  async ready(
    @Res({ passthrough: true }) response: Response
  ): Promise<HealthResponse> {
    const checks = await this.dependencyHealth.check();
    const ready = Object.values(checks).every((value) => value === "ok");
    const payload: HealthResponse = {
      status: ready ? "ok" : "unavailable",
      checks
    };

    if (!ready) {
      response.status(HttpStatus.SERVICE_UNAVAILABLE);
    }
    return payload;
  }
}
