import { execFile } from "node:child_process";
import { randomUUID } from "node:crypto";
import { cp, copyFile, mkdir, mkdtemp, readdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { dirname, join, resolve } from "node:path";
import { tmpdir } from "node:os";

import { PrismaClient } from "@prisma/client";

const execFileAsync = promisify(execFile);
const DATABASE_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/u;
const PREFIX_PATTERN = /^[a-z][a-z0-9_]{0,11}$/u;
const DATABASE_URL_PATTERN = /\bpostgres(?:ql)?:\/\/[^\s]+/giu;

export interface TemporaryPostgresDatabase {
  databaseName: string;
  databaseUrl: string;
  deployMigrations: (migrateThrough?: string) => Promise<void>;
  drop: () => Promise<void>;
}

export interface TemporaryPostgresDatabaseOptions {
  baseUrl?: string;
  migrateThrough?: string;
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

async function migrationSchema(projectRoot: string, migrateThrough?: string): Promise<{ path: string; cleanup: () => Promise<void> }> {
  const sourceSchema = resolve(projectRoot, "prisma/schema.prisma");
  if (migrateThrough === undefined) return { path: sourceSchema, cleanup: () => Promise.resolve() };
  if (!/^\d{14}_[a-z0-9_]+$/u.test(migrateThrough)) throw new Error("Migration cutoff contains unsafe characters.");

  const sourceMigrations = resolve(projectRoot, "prisma/migrations");
  const entries = (await readdir(sourceMigrations, { withFileTypes: true })).filter((entry) => entry.isDirectory()).map(({ name }) => name).sort();
  const cutoff = entries.indexOf(migrateThrough);
  if (cutoff < 0) throw new Error("Migration cutoff was not found.");

  const temporaryRoot = await mkdtemp(join(tmpdir(), "omnicommerce-migrations-"));
  const temporaryPrisma = join(temporaryRoot, "prisma");
  const temporaryMigrations = join(temporaryPrisma, "migrations");
  await mkdir(temporaryMigrations, { recursive: true });
  await copyFile(sourceSchema, join(temporaryPrisma, "schema.prisma"));
  await copyFile(join(sourceMigrations, "migration_lock.toml"), join(temporaryMigrations, "migration_lock.toml"));
  for (const name of entries.slice(0, cutoff + 1)) await cp(join(sourceMigrations, name), join(temporaryMigrations, name), { recursive: true });
  return { path: join(temporaryPrisma, "schema.prisma"), cleanup: () => rm(temporaryRoot, { recursive: true, force: true }) };
}

async function migrate(databaseUrlValue: string, projectRoot: string, migrateThrough?: string): Promise<void> {
  const schema = await migrationSchema(projectRoot, migrateThrough);
  try {
    await execFileAsync(
      "pnpm",
      ["exec", "prisma", "migrate", "deploy", "--schema", schema.path],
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
  } catch (error) {
    const unsafeDetail = typeof error === "object" && error !== null && "stderr" in error ? String(error.stderr) : error instanceof Error ? error.message : String(error);
    const detail = unsafeDetail.replace(DATABASE_URL_PATTERN, "[REDACTED_DATABASE_URL]");
    throw new Error(`Failed to initialize the temporary PostgreSQL database. ${detail}`, { cause: error });
  } finally {
    await schema.cleanup();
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
    await migrate(temporaryUrl, projectRoot, options.migrateThrough);
  } catch (error) {
    await drop().catch(() => undefined);
    throw error;
  }

  return { databaseName, databaseUrl: temporaryUrl, deployMigrations: (migrateThrough?: string) => migrate(temporaryUrl, projectRoot, migrateThrough), drop };
}
