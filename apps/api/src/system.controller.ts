import { Controller, Get, Inject } from "@nestjs/common";
import type { ApiConfig } from "@omnicommerce/config";
import type { SystemInfoResponse } from "@omnicommerce/contracts";
import { getCorrelationId } from "@omnicommerce/observability";

import { Public } from "./auth/auth.decorators.js";
import { API_CONFIG } from "./config.js";

@Public()
@Controller("api/v1/system")
export class SystemController {
  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {}

  @Get("info")
  info(): SystemInfoResponse {
    return {
      data: {
        version: this.config.APP_VERSION,
        environment: this.config.NODE_ENV,
        commit: this.config.GIT_COMMIT ?? null
      },
      meta: {
        correlationId: getCorrelationId() ?? "00000000-0000-4000-8000-000000000000"
      }
    };
  }
}
