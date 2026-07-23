import { MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";

import { workerConfigFactory, WORKER_CONFIG } from "./config.js";
import { CorrelationMiddleware } from "./correlation.middleware.js";
import { HealthController } from "./health.controller.js";
import { WorkerService } from "./worker.service.js";

@Module({
  controllers: [HealthController],
  providers: [
    {
      provide: WORKER_CONFIG,
      useFactory: workerConfigFactory
    },
    WorkerService
  ]
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(CorrelationMiddleware).forRoutes("*");
  }
}
