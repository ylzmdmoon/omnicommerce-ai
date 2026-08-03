import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { CommercialCatalogController } from "./commercial-catalog.controller.js";
import { CommercialCatalogService } from "./commercial-catalog.service.js";

@Module({
  imports: [AuthModule],
  controllers: [CommercialCatalogController],
  providers: [CommercialCatalogService]
})
export class CommercialCatalogModule {}
