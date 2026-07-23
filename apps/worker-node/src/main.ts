import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { loadWorkerConfig } from "@omnicommerce/config";
import { createLogger } from "@omnicommerce/observability";

import { AppModule } from "./app.module.js";

async function bootstrap(): Promise<void> {
  const config = loadWorkerConfig();
  const logger = createLogger("worker-node");
  const app = await NestFactory.create(AppModule, { logger: false });
  app.enableShutdownHooks();
  await app.listen(config.WORKER_NODE_PORT, config.WORKER_NODE_HOST);
  logger.info({ port: config.WORKER_NODE_PORT }, "worker health server listening");
}

void bootstrap();
