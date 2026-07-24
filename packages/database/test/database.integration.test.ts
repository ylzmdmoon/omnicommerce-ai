import { randomUUID } from "node:crypto";

import type { TenantContext } from "@omnicommerce/contracts";
import { OrganizationMemberRepository } from "@omnicommerce/database/tenant-context";
import { PrismaClient } from "@prisma/client";
import { afterAll, describe, expect, it } from "vitest";

const ownerDatabaseUrl =
  process.env.MIGRATION_DATABASE_URL ?? process.env.DATABASE_URL;
const prisma =
  ownerDatabaseUrl === undefined
    ? new PrismaClient()
    : new PrismaClient({ datasourceUrl: ownerDatabaseUrl });
const createdUserIds: string[] = [];
const createdOrganizationIds: string[] = [];
const createdPermissionKeys: string[] = [];

function tenantContext(organizationId: string): TenantContext {
  return {
    organizationId,
    actorId: null,
    correlationId: randomUUID()
  };
}

async function createUser(): Promise<{ id: string }> {
  const user = await prisma.userAccount.create({
    data: {
      emailNormalized: `cw002-${randomUUID()}@example.invalid`,
      displayName: "CW-002 synthetic user"
    },
    select: { id: true }
  });
  createdUserIds.push(user.id);
  return user;
}

async function createOrganization(): Promise<{ id: string }> {
  const organization = await prisma.organization.create({
    data: { name: `CW-002 synthetic organization ${randomUUID()}` },
    select: { id: true }
  });
  createdOrganizationIds.push(organization.id);
  return organization;
}

afterAll(async () => {
  await prisma.userAccount.deleteMany({
    where: { id: { in: createdUserIds } }
  });
  await prisma.organization.deleteMany({
    where: { id: { in: createdOrganizationIds } }
  });
  await prisma.permission.deleteMany({
    where: { key: { in: createdPermissionKeys } }
  });
  await prisma.$disconnect();
});

describe("database tenant foundation", () => {
  it("supports one user in multiple organizations without cross-tenant reads", async () => {
    const [user, organizationA, organizationB] = await Promise.all([
      createUser(),
      createOrganization(),
      createOrganization()
    ]);
    const [memberA, memberB] = await Promise.all([
      prisma.organizationMember.create({
        data: {
          organizationId: organizationA.id,
          userId: user.id
        }
      }),
      prisma.organizationMember.create({
        data: {
          organizationId: organizationB.id,
          userId: user.id
        }
      })
    ]);
    const repository = new OrganizationMemberRepository(prisma);

    await expect(
      repository.findById(tenantContext(organizationA.id), memberA.id)
    ).resolves.toMatchObject({ id: memberA.id });
    await expect(
      repository.findById(tenantContext(organizationA.id), memberB.id)
    ).resolves.toBeNull();
  });

  it("blocks assigning a role from another organization", async () => {
    const [user, organizationA, organizationB] = await Promise.all([
      createUser(),
      createOrganization(),
      createOrganization()
    ]);
    const [memberA, roleB] = await Promise.all([
      prisma.organizationMember.create({
        data: {
          organizationId: organizationA.id,
          userId: user.id
        }
      }),
      prisma.role.create({
        data: {
          organizationId: organizationB.id,
          key: "reviewer",
          name: "Reviewer"
        }
      })
    ]);

    await expect(
      prisma.memberRole.create({
        data: {
          organizationId: organizationA.id,
          memberId: memberA.id,
          roleId: roleB.id
        }
      })
    ).rejects.toMatchObject({
      code: "P2003"
    });
  });

  it("enforces stable resource:action permission keys", async () => {
    const validKey = `fixture-${randomUUID()}:read`;
    createdPermissionKeys.push(validKey);

    await expect(
      prisma.permission.create({
        data: {
          key: validKey,
          description: "Synthetic CW-002 permission"
        }
      })
    ).resolves.toMatchObject({ key: validKey });

    await expect(
      prisma.permission.create({
        data: { key: `invalid-${randomUUID()}` }
      })
    ).rejects.toBeDefined();
  });

  it("stores only a refresh-token hash in the session foundation", async () => {
    const [user, organization] = await Promise.all([
      createUser(),
      createOrganization()
    ]);
    const membership = await prisma.organizationMember.create({
      data: {
        organizationId: organization.id,
        userId: user.id
      }
    });
    const refreshTokenHash = randomUUID().replaceAll("-", "").repeat(2);

    const session = await prisma.authSession.create({
      data: {
        organizationId: organization.id,
        membershipId: membership.id,
        userId: user.id,
        refreshTokenHash,
        familyId: randomUUID(),
        expiresAt: new Date(Date.now() + 60_000)
      }
    });

    expect(session.refreshTokenHash).toBe(refreshTokenHash);
    expect(Object.hasOwn(session, "refreshToken")).toBe(false);
  });
});
