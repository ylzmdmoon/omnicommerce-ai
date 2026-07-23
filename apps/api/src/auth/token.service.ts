import {
  createHash,
  randomBytes,
  randomUUID,
  timingSafeEqual
} from "node:crypto";

import { Inject, Injectable } from "@nestjs/common";
import type { ApiConfig } from "@omnicommerce/config";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";

import { API_CONFIG } from "../config.js";
import type { AccessTokenClaims } from "./auth.types.js";

const tokenClaimsSchema = z.object({
  sub: z.string().uuid(),
  sid: z.string().uuid(),
  org: z.string().uuid(),
  membership: z.string().uuid()
});

@Injectable()
export class TokenService {
  private readonly signingKey: Uint8Array;

  constructor(@Inject(API_CONFIG) private readonly config: ApiConfig) {
    this.signingKey = new TextEncoder().encode(config.AUTH_JWT_SECRET);
  }

  async issueAccessToken(claims: AccessTokenClaims): Promise<string> {
    return new SignJWT({
      sid: claims.sessionId,
      org: claims.organizationId,
      membership: claims.membershipId
    })
      .setProtectedHeader({ alg: "HS256", typ: "JWT" })
      .setSubject(claims.userId)
      .setIssuer(this.config.AUTH_JWT_ISSUER)
      .setAudience(this.config.AUTH_JWT_AUDIENCE)
      .setJti(randomUUID())
      .setIssuedAt()
      .setExpirationTime(
        `${this.config.AUTH_ACCESS_TOKEN_TTL_SECONDS}s`
      )
      .sign(this.signingKey);
  }

  async verifyAccessToken(token: string): Promise<AccessTokenClaims> {
    const verified = await jwtVerify(token, this.signingKey, {
      algorithms: ["HS256"],
      issuer: this.config.AUTH_JWT_ISSUER,
      audience: this.config.AUTH_JWT_AUDIENCE
    });
    const claims = tokenClaimsSchema.parse(verified.payload);

    return {
      userId: claims.sub,
      sessionId: claims.sid,
      organizationId: claims.org,
      membershipId: claims.membership
    };
  }

  createRefreshToken(sessionId: string): string {
    return `${sessionId}.${randomBytes(32).toString("base64url")}`;
  }

  refreshSessionId(refreshToken: string): string | null {
    const [sessionId, secret, extra] = refreshToken.split(".");
    if (
      sessionId === undefined ||
      secret === undefined ||
      extra !== undefined ||
      secret.length < 32 ||
      !z.string().uuid().safeParse(sessionId).success
    ) {
      return null;
    }
    return sessionId;
  }

  hashRefreshToken(refreshToken: string): string {
    return createHash("sha256").update(refreshToken, "utf8").digest("hex");
  }

  refreshTokenMatches(refreshToken: string, expectedHash: string): boolean {
    const candidate = Buffer.from(this.hashRefreshToken(refreshToken), "hex");
    const expected = Buffer.from(expectedHash, "hex");
    return (
      candidate.length === expected.length &&
      timingSafeEqual(candidate, expected)
    );
  }
}
