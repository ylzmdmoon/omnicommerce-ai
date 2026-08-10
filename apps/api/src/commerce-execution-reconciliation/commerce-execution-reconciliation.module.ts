import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommerceExecutionReconciliationController } from "./commerce-execution-reconciliation.controller.js";
import { CommerceExecutionReconciliationService } from "./commerce-execution-reconciliation.service.js";

@Module({ imports: [AuthModule], controllers: [CommerceExecutionReconciliationController], providers: [CommerceExecutionReconciliationService] })
export class CommerceExecutionReconciliationModule {}
