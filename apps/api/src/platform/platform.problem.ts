import {
  ConflictException,
  HttpException,
  HttpStatus
} from "@nestjs/common";
import { getCorrelationId } from "@omnicommerce/observability";

const FALLBACK_CORRELATION_ID = "00000000-0000-4000-8000-000000000000";

function problem(
  status: number,
  code: string,
  title: string,
  detail: string
): Record<string, unknown> {
  return {
    type: `https://errors.omnicommerce.local/${code.toLowerCase().replaceAll("_", "-")}`,
    title,
    status,
    code,
    detail,
    correlationId: getCorrelationId() ?? FALLBACK_CORRELATION_ID
  };
}

export function validationFailed(detail: string): HttpException {
  return new HttpException(
    problem(
      422,
      "VALIDATION_FAILED",
      "Request validation failed",
      detail
    ),
    HttpStatus.UNPROCESSABLE_ENTITY
  );
}

export function concurrencyConflict(): ConflictException {
  return new ConflictException(
    problem(
      409,
      "CONCURRENCY_CONFLICT",
      "Concurrent modification detected",
      "The supplied If-Match version is no longer current."
    )
  );
}

export function idempotencyConflict(): ConflictException {
  return new ConflictException(
    problem(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "Idempotency key conflict",
      "The idempotency key was already used with a different payload."
    )
  );
}

export function operationNotFound(): HttpException {
  return new HttpException(
    problem(
      404,
      "OPERATION_NOT_FOUND",
      "Operation not found",
      "The operation does not exist in the active organization."
    ),
    HttpStatus.NOT_FOUND
  );
}

export function resourceNotFound(detail: string): HttpException {
  return new HttpException(
    problem(
      404,
      "RESOURCE_NOT_FOUND",
      "Resource not found",
      detail
    ),
    HttpStatus.NOT_FOUND
  );
}

export function resourceConflict(detail: string): ConflictException {
  return new ConflictException(
    problem(
      409,
      "RESOURCE_CONFLICT",
      "Resource constraint conflict",
      detail
    )
  );
}

export function resourceStateConflict(detail: string): ConflictException {
  return new ConflictException(
    problem(
      409,
      "RESOURCE_STATE_CONFLICT",
      "Resource state conflict",
      detail
    )
  );
}

export function invalidReference(detail: string): HttpException {
  return new HttpException(
    problem(
      422,
      "INVALID_REFERENCE",
      "Referenced resource is invalid",
      detail
    ),
    HttpStatus.UNPROCESSABLE_ENTITY
  );
}
