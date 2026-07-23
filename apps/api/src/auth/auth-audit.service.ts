import { Injectable } from "@nestjs/common";
import type { Prisma } from "@omnicommerce/database";

import type { RequestMetadata } from "./auth.types.js";

export const AUTH_AUDIT_ACTIONS = {
  loginSucceeded: "auth.login.succeeded",
  loginFailed: "auth.login.failed",
  refreshSucceeded: "auth.refresh.succeeded",
  refreshFailed: "auth.refresh.failed",
  logout: "auth.logout"
} as const;

type AuditClient = Pick<Prisma.TransactionClient, "auditEvent">;

interface AuthenticationAuditInput {
  organizationId: string;
  actorId: string | null;
  action: (typeof AUTH_AUDIT_ACTIONS)[keyof typeof AUTH_AUDIT_ACTIONS];
  resourceId: string | null;
  outcome: "success" | "failure";
  reason?: string;
  metadata: RequestMetadata;
  details?: Record<string, string>;
}

@Injectable()
export class AuthAuditService {
  async record(
    client: AuditClient,
    input: AuthenticationAuditInput
  ): Promise<void> {
    await client.auditEvent.create({
      data: {
        organizationId: input.organizationId,
        actorId: input.actorId,
        action: input.action,
        resourceType: "authentication",
        resourceId: input.resourceId,
        correlationId: input.metadata.correlationId,
        summary: {
          outcome: input.outcome,
          ...(input.reason === undefined ? {} : { reason: input.reason }),
          sourceIp: input.metadata.sourceIp,
          userAgent: input.metadata.userAgent?.slice(0, 256) ?? null,
          ...input.details
        }
      }
    });
  }
}
