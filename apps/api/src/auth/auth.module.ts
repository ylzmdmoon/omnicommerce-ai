import { Module } from "@nestjs/common";
import { APP_GUARD } from "@nestjs/core";

import { apiConfigFactory, API_CONFIG } from "../config.js";
import { AccessTokenGuard } from "./access-token.guard.js";
import { AuthAuditService } from "./auth-audit.service.js";
import { AuthController } from "./auth.controller.js";
import { AuthPrismaService } from "./auth-prisma.service.js";
import { AuthService } from "./auth.service.js";
import { LoginThrottleService } from "./login-throttle.service.js";
import { PasswordService } from "./password.service.js";
import { PermissionGuard } from "./permission.guard.js";
import { TokenService } from "./token.service.js";

@Module({
  controllers: [AuthController],
  providers: [
    {
      provide: API_CONFIG,
      useFactory: apiConfigFactory
    },
    AuthPrismaService,
    PasswordService,
    TokenService,
    AuthAuditService,
    LoginThrottleService,
    AuthService,
    AccessTokenGuard,
    PermissionGuard,
    {
      provide: APP_GUARD,
      useExisting: AccessTokenGuard
    },
    {
      provide: APP_GUARD,
      useExisting: PermissionGuard
    }
  ],
  exports: [API_CONFIG, AuthPrismaService, PasswordService]
})
export class AuthModule {}
