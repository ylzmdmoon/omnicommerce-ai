import { hash as argon2Hash, verify as argon2Verify, argon2id } from "argon2";
import { Prisma, PrismaClient } from "@prisma/client";

import { CW005A_E2E_PERMISSIONS } from "./permissions.js";
import { requireStagingDatabaseIdentity } from "./staging-environment.js";

export const CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS = 5_000;
export const CW005A_BOOTSTRAP_TRANSACTION_TIMEOUT_MS = 20_000;

export interface BootstrapIdentityConfig {
  databaseUrl: string;
  expectedDatabaseName: string;
  organizationKey: string;
  organizationName: string;
  userEmail: string;
  userDisplayName: string;
  userPassword: string;
  roleKey: string;
  roleName: string;
}

export interface BootstrapIdentityResult {
  organizationId: string;
  organizationKey: string;
  userId: string;
  userEmail: string;
  memberId: string;
  roleId: string;
  permissionCount: number;
  status: "CREATED_OR_REPLAYED";
}

export function loadBootstrapIdentityConfig(
  environment: NodeJS.ProcessEnv = process.env
): BootstrapIdentityConfig {
  const identity = requireStagingDatabaseIdentity(environment);
  const userEmail = environment.CW005A_STAGING_USER_EMAIL?.normalize("NFKC").trim().toLowerCase();
  const userPassword = environment.CW005A_STAGING_USER_PASSWORD;
  if (userEmail === undefined || !/^[^\s@]+@[^\s@]+$/u.test(userEmail) || userEmail.length > 320) {
    throw new Error("CW005A_STAGING_USER_EMAIL must be a valid staging email address.");
  }
  if (userPassword === undefined || userPassword.length < 12 || userPassword.length > 1024) {
    throw new Error("CW005A_STAGING_USER_PASSWORD must contain 12-1024 characters.");
  }
  const organizationName = environment.CW005A_ORGANIZATION_NAME?.normalize("NFKC").trim() ?? `CW005A ${identity.organizationKey}`;
  const userDisplayName = environment.CW005A_STAGING_USER_DISPLAY_NAME?.normalize("NFKC").trim() ?? "CW005A Staging Operator";
  return {
    ...identity,
    organizationName,
    userEmail,
    userDisplayName,
    userPassword,
    roleKey: `cw005a.${identity.organizationKey}.operator`,
    roleName: "CW005A Staging Operator"
  };
}

async function passwordHash(current: string | null, password: string): Promise<string> {
  if (current !== null) {
    try {
      if (await argon2Verify(current, password)) return current;
    } catch {
      // Replace invalid legacy test data with the bounded staging password hash.
    }
  }
  return argon2Hash(password, {
    type: argon2id,
    memoryCost: 65_536,
    timeCost: 3,
    parallelism: 1,
    hashLength: 32
  });
}

export async function bootstrapIdentity(
  prisma: PrismaClient,
  config: BootstrapIdentityConfig
): Promise<BootstrapIdentityResult> {
  const identity = await prisma.$queryRaw<Array<{ databaseName: string }>>(
    Prisma.sql`SELECT current_database() AS "databaseName"`
  );
  if (identity[0]?.databaseName !== config.expectedDatabaseName) {
    throw new Error("Connected database identity does not match CW005A_EXPECTED_DATABASE_NAME.");
  }
  const organizationMarker = `cw005a:${config.organizationKey}`;
  const result = await prisma.$transaction(async (tx) => {
    const organizations = await tx.organization.findMany({
      where: { legalName: organizationMarker },
      select: { id: true }
    });
    if (organizations.length > 1) throw new Error("Duplicate CW005A organization identity detected; bootstrap is fail-closed.");
    const organization = organizations[0] ?? await tx.organization.create({
      data: { name: config.organizationName, legalName: organizationMarker }
    });

    const currentUser = await tx.userAccount.findUnique({ where: { emailNormalized: config.userEmail } });
    const hash = await passwordHash(currentUser?.passwordHash ?? null, config.userPassword);
    const user = currentUser === null
      ? await tx.userAccount.create({ data: { emailNormalized: config.userEmail, displayName: config.userDisplayName, passwordHash: hash, status: "ACTIVE" } })
      : await tx.userAccount.update({ where: { id: currentUser.id }, data: { displayName: config.userDisplayName, passwordHash: hash, status: "ACTIVE" } });
    const member = await tx.organizationMember.upsert({
      where: { organizationId_userId: { organizationId: organization.id, userId: user.id } },
      create: { organizationId: organization.id, userId: user.id, status: "ACTIVE" },
      update: { status: "ACTIVE" }
    });
    const role = await tx.role.upsert({
      where: { organizationId_key: { organizationId: organization.id, key: config.roleKey } },
      create: { organizationId: organization.id, key: config.roleKey, name: config.roleName, description: "Exact CW005A API-first E2E permission set." },
      update: { name: config.roleName, description: "Exact CW005A API-first E2E permission set." }
    });
    const existingPermissions = await tx.permission.findMany({
      where: { key: { in: [...CW005A_E2E_PERMISSIONS] } },
      select: { key: true }
    });
    const found = new Set(existingPermissions.map(({ key }) => key));
    const missing = CW005A_E2E_PERMISSIONS.filter((key) => !found.has(key));
    if (missing.length > 0) throw new Error(`Required accepted permission is missing: ${missing.join(",")}`);
    await tx.rolePermission.deleteMany({
      where: { organizationId: organization.id, roleId: role.id, permissionKey: { notIn: [...CW005A_E2E_PERMISSIONS] } }
    });
    await tx.rolePermission.createMany({
      data: CW005A_E2E_PERMISSIONS.map((permissionKey) => ({ organizationId: organization.id, roleId: role.id, permissionKey })),
      skipDuplicates: true
    });
    await tx.memberRole.upsert({
      where: { organizationId_memberId_roleId: { organizationId: organization.id, memberId: member.id, roleId: role.id } },
      create: { organizationId: organization.id, memberId: member.id, roleId: role.id },
      update: {}
    });
    return { organization, user, member, role };
  }, {
    maxWait: CW005A_BOOTSTRAP_TRANSACTION_MAX_WAIT_MS,
    timeout: CW005A_BOOTSTRAP_TRANSACTION_TIMEOUT_MS
  });
  return {
    organizationId: result.organization.id,
    organizationKey: config.organizationKey,
    userId: result.user.id,
    userEmail: config.userEmail,
    memberId: result.member.id,
    roleId: result.role.id,
    permissionCount: CW005A_E2E_PERMISSIONS.length,
    status: "CREATED_OR_REPLAYED"
  };
}

async function main(): Promise<void> {
  const config = loadBootstrapIdentityConfig();
  const prisma = new PrismaClient({ datasourceUrl: config.databaseUrl });
  try {
    await prisma.$connect();
    process.stdout.write(`${JSON.stringify(await bootstrapIdentity(prisma, config))}\n`);
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.endsWith("bootstrap-identity.ts") === true) {
  void main().catch((error: unknown) => {
    process.stderr.write(`${JSON.stringify({ status: "FAILED", message: error instanceof Error ? error.message : "Unknown bootstrap failure" })}\n`);
    process.exitCode = 1;
  });
}
