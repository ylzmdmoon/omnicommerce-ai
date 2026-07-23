import { loadWorkerConfig, type WorkerConfig } from "@omnicommerce/config";

export const WORKER_CONFIG = Symbol("WORKER_CONFIG");

export function workerConfigFactory(): WorkerConfig {
  return loadWorkerConfig();
}
