import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommerceDispatchController } from "./commerce-dispatch.controller.js";
import { CommerceDispatchService } from "./commerce-dispatch.service.js";

@Module({ imports: [AuthModule], controllers: [CommerceDispatchController], providers: [CommerceDispatchService] })
export class CommerceDispatchModule {}
