import { Injectable, type LoggerService } from "@nestjs/common";
import { createLogger } from "@omnicommerce/observability";

@Injectable()
export class StructuredLogger implements LoggerService {
  private readonly logger = createLogger("api");

  log(message: unknown, ...optionalParameters: unknown[]): void {
    this.logger.info({ context: optionalParameters }, this.toMessage(message));
  }

  error(message: unknown, ...optionalParameters: unknown[]): void {
    this.logger.error({ context: optionalParameters }, this.toMessage(message));
  }

  warn(message: unknown, ...optionalParameters: unknown[]): void {
    this.logger.warn({ context: optionalParameters }, this.toMessage(message));
  }

  debug(message: unknown, ...optionalParameters: unknown[]): void {
    this.logger.debug({ context: optionalParameters }, this.toMessage(message));
  }

  verbose(message: unknown, ...optionalParameters: unknown[]): void {
    this.logger.trace({ context: optionalParameters }, this.toMessage(message));
  }

  private toMessage(message: unknown): string {
    return typeof message === "string" ? message : JSON.stringify(message);
  }
}
