import { Module } from "@nestjs/common";

import { AuthModule } from "../auth/auth.module.js";
import { EnvironmentCredentialResolver } from "./credential-resolver.js";
import { CommerceExecutionRuntimeController } from "./commerce-execution-runtime.controller.js";
import { EXECUTION_CREDENTIAL_RESOLVER, EXECUTION_DNS_RESOLVER, EXECUTION_HTTPS_TRANSPORT, CommerceExecutionRuntimeService } from "./commerce-execution-runtime.service.js";
import { NodeExecutionDnsResolver } from "./dns-policy.js";
import { NodeHttpsExecutionTransport } from "./https-transport.js";

@Module({
  imports: [AuthModule],
  controllers: [CommerceExecutionRuntimeController],
  providers: [
    CommerceExecutionRuntimeService,
    { provide: EXECUTION_DNS_RESOLVER, useClass: NodeExecutionDnsResolver },
    { provide: EXECUTION_CREDENTIAL_RESOLVER, useFactory: (): EnvironmentCredentialResolver => new EnvironmentCredentialResolver() },
    { provide: EXECUTION_HTTPS_TRANSPORT, useClass: NodeHttpsExecutionTransport }
  ]
})
export class CommerceExecutionRuntimeModule {}
