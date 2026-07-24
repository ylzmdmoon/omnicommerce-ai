import {
  ArgumentsHost,
  Catch,
  HttpException,
  type ExceptionFilter
} from "@nestjs/common";
import type { Response } from "express";

function isProblem(
  value: unknown
): value is Record<string, unknown> {
  return (
    value !== null &&
    typeof value === "object" &&
    typeof Reflect.get(value, "type") === "string" &&
    typeof Reflect.get(value, "title") === "string" &&
    typeof Reflect.get(value, "status") === "number" &&
    typeof Reflect.get(value, "code") === "string"
  );
}

@Catch(HttpException)
export class HttpProblemFilter implements ExceptionFilter<HttpException> {
  catch(exception: HttpException, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const payload = exception.getResponse();
    response
      .status(exception.getStatus())
      .type(isProblem(payload) ? "application/problem+json" : "application/json")
      .send(payload);
  }
}
