import { MiddlewareConsumer, Module, type NestModule } from "@nestjs/common";
import { APP_FILTER } from "@nestjs/core";

import { AuthModule } from "./auth/auth.module.js";
import { AIGovernanceModule } from "./ai-governance/ai-governance.module.js";
import { AssetsModule } from "./assets/assets.module.js";
import { apiConfigFactory, API_CONFIG } from "./config.js";
import { CorrelationMiddleware } from "./correlation.middleware.js";
import { CommerceBoundaryModule } from "./commerce-boundary/commerce-boundary.module.js";
import { CommerceDispatchModule } from "./commerce-dispatch/commerce-dispatch.module.js";
import { CommerceExecutionModule } from "./commerce-execution/commerce-execution.module.js";
import { CommerceExecutionRuntimeModule } from "./commerce-execution-runtime/commerce-execution-runtime.module.js";
import { CommerceExecutionReconciliationModule } from "./commerce-execution-reconciliation/commerce-execution-reconciliation.module.js";
import { CommerceExecutionRetryAuthorizationModule } from "./commerce-execution-retry-authorization/commerce-execution-retry-authorization.module.js";
import { CommerceExecutionTicketLineageModule } from "./commerce-execution-ticket-lineage/commerce-execution-ticket-lineage.module.js";
import { CommercialCatalogModule } from "./commercial-catalog/commercial-catalog.module.js";
import { DependencyHealthService } from "./dependency-health.service.js";
import { HealthController } from "./health.controller.js";
import { HttpProblemFilter } from "./http-problem.filter.js";
import { KnowledgeModule } from "./knowledge/knowledge.module.js";
import { MarketIntelligenceModule } from "./market-intelligence/market-intelligence.module.js";
import { OpportunityModule } from "./opportunity/opportunity.module.js";
import { OrderCommitmentModule } from "./order-commitment/order-commitment.module.js";
import { ExperimentLearningModule } from "./experiment-learning/experiment-learning.module.js";
import { PlatformModule } from "./platform/platform.module.js";
import { PricingCapacityModule } from "./pricing-capacity/pricing-capacity.module.js";
import { ProductCoreModule } from "./product-core/product-core.module.js";
import { StructuredLogger } from "./structured-logger.service.js";
import { SystemController } from "./system.controller.js";

@Module({
  imports: [
    AuthModule,
    AIGovernanceModule,
    PlatformModule,
    ProductCoreModule,
    AssetsModule,
    KnowledgeModule,
    MarketIntelligenceModule,
    OpportunityModule,
    ExperimentLearningModule,
    CommerceBoundaryModule,
    CommercialCatalogModule,
    PricingCapacityModule,
    OrderCommitmentModule,
    CommerceDispatchModule,
    CommerceExecutionModule,
    CommerceExecutionRuntimeModule,
    CommerceExecutionReconciliationModule,
    CommerceExecutionRetryAuthorizationModule,
    CommerceExecutionTicketLineageModule
  ],
  controllers: [HealthController, SystemController],
  providers: [
    {
      provide: API_CONFIG,
      useFactory: apiConfigFactory
    },
    {
      provide: APP_FILTER,
      useClass: HttpProblemFilter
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
