import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { AIGovernanceController } from "./ai-governance.controller.js";
import { AIGovernanceService } from "./ai-governance.service.js";

@Module({
  imports: [AuthModule],
  controllers: [AIGovernanceController],
  providers: [AIGovernanceService]
})
export class AIGovernanceModule {}
