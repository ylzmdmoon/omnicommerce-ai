import { Injectable, type NestMiddleware } from "@nestjs/common";
import {
  createLogger,
  normalizeCorrelationId,
  runWithCorrelation
} from "@omnicommerce/observability";
import type { NextFunction, Request, Response } from "express";

@Injectable()
export class CorrelationMiddleware implements NestMiddleware {
  private readonly logger = createLogger("worker-node-http");

  use(request: Request, response: Response, next: NextFunction): void {
    const correlationId = normalizeCorrelationId(request.header("x-correlation-id"));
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
