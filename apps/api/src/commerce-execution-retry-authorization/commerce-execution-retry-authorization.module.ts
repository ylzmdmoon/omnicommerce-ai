import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommerceExecutionRetryAuthorizationController } from "./commerce-execution-retry-authorization.controller.js";
import { CommerceExecutionRetryAuthorizationService } from "./commerce-execution-retry-authorization.service.js";

@Module({ imports: [AuthModule], controllers: [CommerceExecutionRetryAuthorizationController], providers: [CommerceExecutionRetryAuthorizationService] })
export class CommerceExecutionRetryAuthorizationModule {}
