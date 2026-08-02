import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { MarketIntelligenceController } from "./market-intelligence.controller.js";
import { MarketIntelligenceService } from "./market-intelligence.service.js";

@Module({
  imports: [AuthModule],
  controllers: [MarketIntelligenceController],
  providers: [MarketIntelligenceService]
})
export class MarketIntelligenceModule {}
