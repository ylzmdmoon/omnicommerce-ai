import { Inject, Injectable } from "@nestjs/common";
import type {
  OperationStatus,
  OperationStatusResponse,
  TenantContext
} from "@omnicommerce/contracts";
import { formatAggregateEtag } from "@omnicommerce/database";

import { AuthPrismaService } from "../auth/auth-prisma.service.js";
import { operationNotFound } from "./platform.problem.js";

function operationStatus(status: string): OperationStatus {
  switch (status) {
    case "PENDING":
    case "RETRY_WAIT":
      return "PENDING";
    case "LEASED":
    case "RUNNING":
      return "RUNNING";
    case "SUCCEEDED":
      return "SUCCEEDED";
    case "CANCELLED":
      return "CANCELLED";
    default:
      return "FAILED";
  }
}

@Injectable()
export class PlatformService {
  constructor(
    @Inject(AuthPrismaService)
    private readonly prisma: AuthPrismaService
  ) {}

  async operation(
    tenant: TenantContext,
    operationId: string
  ): Promise<{
    response: OperationStatusResponse;
    etag: string;
  }> {
    const job = await this.prisma.withTenant(tenant, (transaction) =>
      transaction.backgroundJob.findFirst({
        where: {
          id: operationId,
          organizationId: tenant.organizationId
        }
      })
    );
    if (job === null) {
      throw operationNotFound();
    }
    return {
      response: {
        data: {
          operationId: job.id,
          operationType: job.jobType,
          status: operationStatus(job.status),
          consistency: "EVENTUAL",
          createdAt: job.createdAt.toISOString(),
          updatedAt: job.updatedAt.toISOString(),
          errorCode: job.lastErrorCode
        },
        meta: { correlationId: tenant.correlationId }
      },
      etag: formatAggregateEtag(job.rowVersion)
    };
  }
}
