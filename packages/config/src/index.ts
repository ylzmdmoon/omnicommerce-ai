import { z } from "zod";

const baseSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  APP_VERSION: z.string().min(1).default("0.1.0"),
  GIT_COMMIT: z.preprocess(
    (value) => (value === "" ? undefined : value),
    z.string().min(1).optional()
  ),
  DATABASE_URL: z.url().startsWith("postgresql://"),
  REDIS_URL: z.url().startsWith("redis://"),
  LOG_LEVEL: z
    .enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"])
    .default("info")
});

const apiSchema = baseSchema.extend({
  API_HOST: z.string().min(1).default("0.0.0.0"),
  API_PORT: z.coerce.number().int().positive().max(65535).default(3001),
  MINIO_ENDPOINT: z.url(),
  MINIO_BUCKET: z.string().min(1),
  MINIO_APP_ACCESS_KEY: z.string().min(3),
  MINIO_APP_SECRET_KEY: z.string().min(8),
  AUTH_JWT_SECRET: z.string().min(32),
  AUTH_JWT_ISSUER: z.string().min(1).default("omnicommerce-api"),
  AUTH_JWT_AUDIENCE: z.string().min(1).default("omnicommerce-web"),
  AUTH_ACCESS_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .max(900)
    .default(600),
  AUTH_REFRESH_TOKEN_TTL_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .max(31_536_000)
    .default(2_592_000),
  AUTH_LOGIN_MAX_FAILURES: z.coerce
    .number()
    .int()
    .positive()
    .max(20)
    .default(5),
  AUTH_LOGIN_WINDOW_SECONDS: z.coerce
    .number()
    .int()
    .positive()
    .max(3_600)
    .default(900),
  AUTH_REFRESH_COOKIE_NAME: z
    .string()
    .regex(/^[A-Za-z0-9_-]+$/u)
    .default("omnicommerce_refresh"),
  AUTH_REFRESH_COOKIE_SECURE: z
    .enum(["true", "false"])
    .transform((value) => value === "true")
    .default(true),
  AUTH_REFRESH_COOKIE_SAME_SITE: z
    .enum(["strict", "lax"])
    .default("strict")
});

const workerSchema = baseSchema.extend({
  WORKER_NODE_HOST: z.string().min(1).default("0.0.0.0"),
  WORKER_NODE_PORT: z.coerce.number().int().positive().max(65535).default(3002),
  MINIO_ENDPOINT: z.url(),
  MINIO_BUCKET: z.string().min(1),
  MINIO_APP_ACCESS_KEY: z.string().min(3),
  MINIO_APP_SECRET_KEY: z.string().min(8),
  PLATFORM_JOB_LEASE_SECONDS: z.coerce.number().int().min(5).max(300).default(30),
  PLATFORM_JOB_HEARTBEAT_SECONDS: z.coerce.number().int().min(1).max(60).default(10),
  PLATFORM_JOB_MAX_ATTEMPTS: z.coerce.number().int().min(1).max(20).default(5),
  PLATFORM_RETRY_BASE_SECONDS: z.coerce.number().int().min(1).max(60).default(5),
  PLATFORM_RETRY_MAX_SECONDS: z.coerce.number().int().min(5).max(3600).default(300),
  PLATFORM_JOB_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(10),
  PLATFORM_OUTBOX_BATCH_SIZE: z.coerce.number().int().min(1).max(100).default(50),
  PLATFORM_WORKER_POLL_MS: z.coerce.number().int().min(100).max(60_000).default(1000)
}).superRefine((config, context) => {
  if (config.PLATFORM_JOB_HEARTBEAT_SECONDS >= config.PLATFORM_JOB_LEASE_SECONDS) {
    context.addIssue({
      code: "custom",
      path: ["PLATFORM_JOB_HEARTBEAT_SECONDS"],
      message: "heartbeat must be shorter than the job lease"
    });
  }
  if (config.PLATFORM_RETRY_BASE_SECONDS > config.PLATFORM_RETRY_MAX_SECONDS) {
    context.addIssue({
      code: "custom",
      path: ["PLATFORM_RETRY_BASE_SECONDS"],
      message: "retry base must not exceed retry maximum"
    });
  }
});

export type ApiConfig = z.infer<typeof apiSchema>;
export type WorkerConfig = z.infer<typeof workerSchema>;

function parseEnvironment<T>(schema: z.ZodType<T>, environment: NodeJS.ProcessEnv): T {
  const result = schema.safeParse(environment);
  if (!result.success) {
    const details = result.error.issues
      .map((issue) => `${issue.path.join(".") || "environment"}: ${issue.message}`)
      .join("; ");
    throw new Error(`Invalid environment configuration: ${details}`);
  }
  return result.data;
}

export function loadApiConfig(environment: NodeJS.ProcessEnv = process.env): ApiConfig {
  return parseEnvironment(apiSchema, environment);
}

export function loadWorkerConfig(environment: NodeJS.ProcessEnv = process.env): WorkerConfig {
  return parseEnvironment(workerSchema, environment);
}
