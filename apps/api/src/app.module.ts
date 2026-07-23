import { MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";

import { AuthModule } from "./auth/auth.module.js";
import { apiConfigFactory, API_CONFIG } from "./config.js";
import { CorrelationMiddleware } from "./correlation.middleware.js";
import { DependencyHealthService } from "./dependency-health.service.js";
import { HealthController } from "./health.controller.js";
import { StructuredLogger } from "./structured-logger.service.js";
import { SystemController } from "./system.controller.js";

@Module({
  imports: [AuthModule],
  controllers: [HealthController, SystemController],
  providers: [
    {
      provide: API_CONFIG,
      useFactory: apiConfigFactory
    },
    DependencyHealthService,
    StructuredLogger
  ]
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationMiddleware).forRoutes("*");
  }
}
