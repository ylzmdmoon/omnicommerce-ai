import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommerceExecutionController } from "./commerce-execution.controller.js";
import { CommerceExecutionService } from "./commerce-execution.service.js";

@Module({ imports: [AuthModule], controllers: [CommerceExecutionController], providers: [CommerceExecutionService] })
export class CommerceExecutionModule {}
