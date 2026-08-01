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

export function idempotencyInProgress(): ConflictException {
  return new ConflictException(
    problem(
      409,
      "IDEMPOTENCY_IN_PROGRESS",
      "Idempotent command is still processing",
      "The idempotent command has not completed yet."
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

export function codedConflict(
  code: string,
  title: string,
  detail: string
): ConflictException {
  return new ConflictException(problem(409, code, title, detail));
}

export function codedUnprocessable(
  code: string,
  title: string,
  detail: string
): HttpException {
  return new HttpException(
    problem(422, code, title, detail),
    HttpStatus.UNPROCESSABLE_ENTITY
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

export function hashMismatch(): HttpException {
  return new HttpException(
    problem(
      422,
      "HASH_MISMATCH",
      "Uploaded object hash mismatch",
      "The uploaded object does not match the declared SHA-256."
    ),
    HttpStatus.UNPROCESSABLE_ENTITY
  );
}

export function mimeMismatch(): HttpException {
  return new HttpException(
    problem(
      422,
      "MIME_MISMATCH",
      "Uploaded object MIME mismatch",
      "The detected file type or size does not match the prepared upload."
    ),
    HttpStatus.UNPROCESSABLE_ENTITY
  );
}

export function missingObject(): HttpException {
  return new HttpException(
    problem(
      422,
      "MISSING_OBJECT",
      "Uploaded object is missing",
      "The prepared MinIO object does not exist."
    ),
    HttpStatus.UNPROCESSABLE_ENTITY
  );
}

export function unsafeUpload(code: string): HttpException {
  const stableCode = /^[A-Z][A-Z0-9_]{1,63}$/u.test(code)
    ? code
    : "INVALID_UPLOAD";
  return new HttpException(
    problem(
      422,
      stableCode,
      "Uploaded object rejected",
      "The uploaded object violates the declared type or safe structural limits."
    ),
    HttpStatus.UNPROCESSABLE_ENTITY
  );
}
