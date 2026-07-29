import {
  type CallHandler,
  type ExecutionContext,
  Injectable,
  type NestInterceptor
} from "@nestjs/common";
import { formatAggregateEtag } from "@omnicommerce/database";
import type { Response } from "express";
import type { Observable } from "rxjs";
import { tap } from "rxjs";

function resourceVersion(value: unknown): number | null {
  const data =
    value !== null && typeof value === "object"
      ? (value as Record<string, unknown>).data
      : null;
  const version =
    data !== null && typeof data === "object"
      ? (data as Record<string, unknown>).version
      : null;
  return typeof version === "number" ? version : null;
}

@Injectable()
export class ProductCoreVersionInterceptor implements NestInterceptor {
  intercept(
    context: ExecutionContext,
    next: CallHandler
  ): Observable<unknown> {
    const response = context.switchToHttp().getResponse<Response>();
    return next.handle().pipe(
      tap((value) => {
        const version = resourceVersion(value);
        if (version !== null) {
          response.setHeader("ETag", formatAggregateEtag(version));
          response.setHeader("Cache-Control", "no-store");
        }
      })
    );
  }
}
