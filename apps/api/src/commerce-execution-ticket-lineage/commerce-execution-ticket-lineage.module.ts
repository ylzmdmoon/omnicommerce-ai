import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommerceExecutionTicketLineageController } from "./commerce-execution-ticket-lineage.controller.js";
import { CommerceExecutionTicketLineageService } from "./commerce-execution-ticket-lineage.service.js";

@Module({ imports: [AuthModule], controllers: [CommerceExecutionTicketLineageController], providers: [CommerceExecutionTicketLineageService] })
export class CommerceExecutionTicketLineageModule {}
