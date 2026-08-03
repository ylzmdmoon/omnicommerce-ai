import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { OrderCommitmentController } from "./order-commitment.controller.js";
import { OrderCommitmentService } from "./order-commitment.service.js";

@Module({ imports: [AuthModule], controllers: [OrderCommitmentController], providers: [OrderCommitmentService] })
export class OrderCommitmentModule {}
