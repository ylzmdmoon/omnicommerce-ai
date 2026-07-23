import { Injectable, type NestMiddleware } from "@nestjs/common";
import {
  createLogger,
  normalizeCorrelationId,
  runWithCorrelation
} from "@omnicommerce/observability";
import type { NextFunction, Request, Response } from "express";

@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  private readonly logger = createLogger("api-http");

  use(request: Request, response: Response, next: NextFunction): void {
    const candidate = request.header("x-correlation-id");
    const correlationId = normalizeCorrelationId(candidate);

    response.setHeader("x-correlation-id", correlationId);
    runWithCorrelation(correlationId, () => {
      response.on("finish", () => {
        this.logger.info(
          {
            method: request.method,
            path: request.path,
            statusCode: response.statusCode
          },
          "request completed"
        );
      });
      next();
    });
  }
}
