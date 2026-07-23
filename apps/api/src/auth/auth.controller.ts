import {
  Body,
  Controller,
  Get,
  HttpCode,
  HttpStatus,
  Inject,
  Post,
  Req,
  Res
} from "@nestjs/common";
import type { ApiConfig } from "@omnicommerce/config";
import type {
  AuthTokenResponse,
  CurrentOrganizationResponse,
  CurrentUserResponse
} from "@omnicommerce/contracts";
import { getCorrelationId } from "@omnicommerce/observability";
import type { Request, Response } from "express";

import { API_CONFIG } from "../config.js";
import {
  CurrentAuthentication,
  Public,
  RequirePermissions
} from "./auth.decorators.js";
import { invalidAuthRequest } from "./auth.problem.js";
import { loginSchema } from "./auth.schemas.js";
import { AuthService } from "./auth.service.js";
import type {
  AuthenticationContext,
  RequestMetadata
} from "./auth.types.js";

@Controller("api/v1/auth")
export class AuthController {
  constructor(
    @Inject(AuthService)
    private readonly auth: AuthService,
    @Inject(API_CONFIG) private readonly config: ApiConfig
  ) {}

  @Public()
  @Post("login")
  @HttpCode(HttpStatus.OK)
  async login(
    @Body() body: unknown,
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthTokenResponse> {
    const parsed = loginSchema.safeParse(body);
    if (!parsed.success) {
      throw invalidAuthRequest();
    }
    const authentication = await this.auth.login(
      parsed.data,
      this.requestMetadata(request)
    );
    this.setRefreshCookie(response, authentication.refreshToken);
    response.setHeader("Cache-Control", "no-store");
    return authentication.response;
  }

  @Public()
  @Post("refresh")
  @HttpCode(HttpStatus.OK)
  async refresh(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<AuthTokenResponse> {
    const authentication = await this.auth.refresh(
      this.refreshCookie(request) ?? "",
      this.requestMetadata(request)
    );
    this.setRefreshCookie(response, authentication.refreshToken);
    response.setHeader("Cache-Control", "no-store");
    return authentication.response;
  }

  @Public()
  @Post("logout")
  @HttpCode(HttpStatus.NO_CONTENT)
  async logout(
    @Req() request: Request,
    @Res({ passthrough: true }) response: Response
  ): Promise<void> {
    await this.auth.logout(
      this.refreshCookie(request),
      this.requestMetadata(request)
    );
    response.clearCookie(
      this.config.AUTH_REFRESH_COOKIE_NAME,
      this.cookieOptions()
    );
  }

  @Get("me")
  me(
    @CurrentAuthentication() authentication: AuthenticationContext
  ): CurrentUserResponse {
    return {
      data: {
        user: authentication.user,
        organization: authentication.organization,
        permissions: authentication.permissions
      },
      meta: { correlationId: authentication.tenant.correlationId }
    };
  }

  @RequirePermissions("organization:view")
  @Get("organization")
  organization(
    @CurrentAuthentication() authentication: AuthenticationContext
  ): CurrentOrganizationResponse {
    return {
      data: authentication.organization,
      meta: { correlationId: authentication.tenant.correlationId }
    };
  }

  private setRefreshCookie(response: Response, refreshToken: string): void {
    response.cookie(
      this.config.AUTH_REFRESH_COOKIE_NAME,
      refreshToken,
      {
        ...this.cookieOptions(),
        maxAge: this.config.AUTH_REFRESH_TOKEN_TTL_SECONDS * 1000
      }
    );
  }

  private cookieOptions(): {
    httpOnly: true;
    secure: boolean;
    sameSite: "strict" | "lax";
    path: string;
  } {
    return {
      httpOnly: true,
      secure: this.config.AUTH_REFRESH_COOKIE_SECURE,
      sameSite: this.config.AUTH_REFRESH_COOKIE_SAME_SITE,
      path: "/api/v1/auth"
    };
  }

  private refreshCookie(request: Request): string | null {
    const cookieHeader = request.headers.cookie;
    if (cookieHeader === undefined) {
      return null;
    }
    for (const item of cookieHeader.split(";")) {
      const separator = item.indexOf("=");
      if (separator < 0) {
        continue;
      }
      const name = item.slice(0, separator).trim();
      if (name === this.config.AUTH_REFRESH_COOKIE_NAME) {
        return decodeURIComponent(item.slice(separator + 1).trim());
      }
    }
    return null;
  }

  private requestMetadata(request: Request): RequestMetadata {
    return {
      correlationId:
        getCorrelationId() ??
        "00000000-0000-4000-8000-000000000000",
      sourceIp: request.ip || request.socket.remoteAddress || null,
      userAgent: request.headers["user-agent"] ?? null
    };
  }
}
