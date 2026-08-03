import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommerceBoundaryController } from "./commerce-boundary.controller.js";
import { CommerceBoundaryService } from "./commerce-boundary.service.js";

@Module({ imports: [AuthModule], controllers: [CommerceBoundaryController], providers: [CommerceBoundaryService] })
export class CommerceBoundaryModule {}
