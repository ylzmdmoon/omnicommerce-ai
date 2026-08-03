import { Module } from "@nestjs/common";
import { AuthModule } from "../auth/auth.module.js";
import { PricingCapacityController } from "./pricing-capacity.controller.js";
import { PricingCapacityService } from "./pricing-capacity.service.js";
@Module({ imports:[AuthModule], controllers:[PricingCapacityController], providers:[PricingCapacityService] })
export class PricingCapacityModule {}
