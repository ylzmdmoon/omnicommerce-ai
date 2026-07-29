import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { ProductCoreController } from "./product-core.controller.js";
import { ProductCoreService } from "./product-core.service.js";

@Module({
  imports: [AuthModule],
  controllers: [ProductCoreController],
  providers: [ProductCoreService]
})
export class ProductCoreModule {}
