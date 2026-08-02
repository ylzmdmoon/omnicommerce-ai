import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { dirname, resolve } from "node:path";

import { PrismaClient } from "@prisma/client";

const execFileAsync = promisify(execFile);
const DATABASE_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/u;
const PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,11}$/u;

export interface TemporaryPostgresDatabase {
  databaseName: string;
  databaseUrl: string;
  drop: () => Promise<void>;
}

export interface TemporaryPostgresDatabaseOptions {
  baseUrl?: string;
  prefix: string;
  projectRoot?: string;
}

function databaseUrl(baseUrl: string, databaseName: string): string {
  const value = new URL(baseUrl);
  if (value.protocol !== "postgresql:" && value.protocol !== "postgres:") {
    throw new Error("Temporary database base URL must use PostgreSQL.");
  }
  value.pathname = `/${databaseName}`;
  return value.toString();
}

async function migrate(databaseUrlValue: string, projectRoot: string): Promise<void> {
  try {
    await execFileAsync(
      "pnpm",
      ["exec", "prisma", "migrate", "deploy", "--schema", "prisma/schema.prisma"],
      {
        cwd: projectRoot,
        env: {
          ...process.env,
          DATABASE_URL: databaseUrlValue,
          MIGRATION_DATABASE_URL: databaseUrlValue
        },
        maxBuffer: 10 * 1024 * 1024
      }
    );
  } catch {
    throw new Error("Failed to initialize the temporary PostgreSQL database.");
  }
}

export async function createTemporaryPostgresDatabase(
  options: TemporaryPostgresDatabaseOptions
): Promise<TemporaryPostgresDatabase> {
  if (!PREFIX_PATTERN.test(options.prefix)) {
    throw new Error("Temporary database prefix contains unsafe characters.");
  }

  const baseUrl = options.baseUrl
    ?? process.env.MIGRATION_DATABASE_URL
    ?? process.env.DATABASE_URL;
  if (baseUrl === undefined) {
    throw new Error("A PostgreSQL owner URL is required for temporary database tests.");
  }

  const databaseName = `omnicommerce_test_${options.prefix}_${randomUUID().replaceAll("-", "")}`;
  if (!DATABASE_NAME_PATTERN.test(databaseName)) {
    throw new Error("Generated temporary database name is unsafe.");
  }

  const projectRoot = options.projectRoot
    ?? resolve(dirname(fileURLToPath(import.meta.url)), "../../../..");
  const maintenanceUrl = databaseUrl(baseUrl, "postgres");
  const temporaryUrl = databaseUrl(baseUrl, databaseName);
  const administrator = new PrismaClient({ datasourceUrl: maintenanceUrl });
  let created = false;
  let dropped = false;

  const drop = async (): Promise<void> => {
    if (!created || dropped) {
      return;
    }
    const cleanup = new PrismaClient({ datasourceUrl: maintenanceUrl });
    try {
      await cleanup.$executeRawUnsafe(`DROP DATABASE "${databaseName}" WITH (FORCE)`);
      dropped = true;
    } finally {
      await cleanup.$disconnect();
    }
  };

  try {
    await administrator.$executeRawUnsafe(`CREATE DATABASE "${databaseName}"`);
    created = true;
  } finally {
    await administrator.$disconnect();
  }

  try {
    await migrate(temporaryUrl, projectRoot);
  } catch (error) {
    await drop().catch(() => undefined);
    throw error;
  }

  return { databaseName, databaseUrl: temporaryUrl, drop };
}
