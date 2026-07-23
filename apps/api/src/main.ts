import "reflect-metadata";

import { NestFactory } from "@nestjs/core";
import { loadApiConfig } from "@omnicommerce/config";

import { AppModule } from "./app.module.js";
import { StructuredLogger } from "./structured-logger.service.js";

async function bootstrap(): Promise<void> {
  const config = loadApiConfig();
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  app.useLogger(app.get(StructuredLogger));
  app.enableShutdownHooks();
  await app.listen(config.API_PORT, config.API_HOST);
}

void bootstrap();
