import {
  Controller,
  Get,
  HttpStatus,
  Inject,
  Res
} from "@nestjs/common";
import type { HealthResponse } from "@omnicommerce/contracts";
import type { Response } from "express";

import { WorkerService } from "./worker.service.js";

@Controller("health")
export class HealthController {
  constructor(@Inject(WorkerService) private readonly worker: WorkerService) {}

  @Get("live")
  live(): HealthResponse {
    return { status: "ok", checks: { process: "ok" } };
  }

  @Get("ready")
  async ready(
    @Res({ passthrough: true }) response: Response
  ): Promise<HealthResponse> {
    const checks = await this.worker.health();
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
