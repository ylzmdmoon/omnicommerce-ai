import type { TenantContext } from "@omnicommerce/contracts";
import {
  expireEvidenceRevision,
  KnowledgeNotFoundError,
  KnowledgeStateConflictError,
  type BackgroundJob,
  type PrismaClient
} from "@omnicommerce/database";

import {
  payloadUuid,
  PermanentAssetJobError
} from "./asset-job-handlers.js";

export class KnowledgeJobHandlers {
  constructor(private readonly prisma: PrismaClient) {}

  async execute(job: BackgroundJob, tenant: TenantContext): Promise<void> {
    if (job.jobType !== "knowledge.evidence.expire") {
      throw new PermanentAssetJobError(
        "UNREGISTERED_JOB_TYPE",
        `No knowledge handler is registered for job type ${job.jobType}.`
      );
    }
    const evidenceRevisionId = payloadUuid(job, "evidenceRevisionId");
    try {
      await expireEvidenceRevision(
        this.prisma,
        {
          ...tenant,
          correlationId: job.correlationId,
          causationId: job.id
        },
        `${job.id}:expire`,
        evidenceRevisionId
      );
    } catch (error) {
      if (
        error instanceof KnowledgeNotFoundError ||
        error instanceof KnowledgeStateConflictError
      ) {
        throw new PermanentAssetJobError(
          "EVIDENCE_EXPIRY_INVALID_STATE",
          error.message
        );
      }
      throw error;
    }
  }
}
