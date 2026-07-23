import type { TenantContext } from "@omnicommerce/contracts";
import type { OrganizationMember, PrismaClient } from "@prisma/client";

export class TenantBoundaryError extends Error {
  constructor() {
    super("Resource does not belong to the active organization");
    this.name = "TenantBoundaryError";
  }
}

export function assertTenantResource(
  context: TenantContext,
  resourceOrganizationId: string
): void {
  if (context.organizationId !== resourceOrganizationId) {
    throw new TenantBoundaryError();
  }
}

export class OrganizationMemberRepository {
  constructor(private readonly prisma: PrismaClient) {}

  findById(
    context: TenantContext,
    memberId: string
  ): Promise<OrganizationMember | null> {
    return this.prisma.organizationMember.findUnique({
      where: {
        organizationId_id: {
          organizationId: context.organizationId,
          id: memberId
        }
      }
    });
  }

  list(context: TenantContext): Promise<OrganizationMember[]> {
    return this.prisma.organizationMember.findMany({
      where: { organizationId: context.organizationId },
      orderBy: { createdAt: "asc" }
    });
  }
}
