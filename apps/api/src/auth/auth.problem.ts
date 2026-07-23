import {
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
  UnauthorizedException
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

export function invalidAuthRequest(): BadRequestException {
  return new BadRequestException(
    problem(400, "AUTH_INVALID_REQUEST", "Invalid authentication request", "Request validation failed.")
  );
}

export function invalidCredentials(): UnauthorizedException {
  return new UnauthorizedException(
    problem(
      401,
      "AUTH_INVALID_CREDENTIALS",
      "Authentication failed",
      "Email, password, or organization is invalid."
    )
  );
}

export function invalidToken(): UnauthorizedException {
  return new UnauthorizedException(
    problem(401, "AUTH_INVALID_TOKEN", "Authentication failed", "The authentication token is invalid or expired.")
  );
}

export function permissionDenied(): ForbiddenException {
  return new ForbiddenException(
    problem(
      403,
      "AUTH_PERMISSION_DENIED",
      "Permission denied",
      "The active organization membership lacks a required permission."
    )
  );
}

export function loginRateLimited(): HttpException {
  return new HttpException(
    problem(
      429,
      "AUTH_RATE_LIMITED",
      "Too many authentication attempts",
      "Try again after the login protection window expires."
    ),
    HttpStatus.TOO_MANY_REQUESTS
  );
}
