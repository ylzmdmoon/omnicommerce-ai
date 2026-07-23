import { randomBytes } from "node:crypto";

import { Injectable } from "@nestjs/common";
import {
  argon2id,
  hash as argon2Hash,
  verify as argon2Verify
} from "argon2";

const ARGON2_OPTIONS = {
  type: argon2id,
  memoryCost: 65_536,
  timeCost: 3,
  parallelism: 1,
  hashLength: 32
} as const;

@Injectable()
export class PasswordService {
  private readonly dummyHash = argon2Hash(
    randomBytes(32).toString("base64url"),
    ARGON2_OPTIONS
  );

  async hashPassword(password: string): Promise<string> {
    if (password.length < 12 || password.length > 1024) {
      throw new Error("Password must contain between 12 and 1024 characters");
    }
    return argon2Hash(password, ARGON2_OPTIONS);
  }

  async verifyPassword(
    password: string,
    passwordHash: string | null
  ): Promise<boolean> {
    try {
      return await argon2Verify(
        passwordHash ?? (await this.dummyHash),
        password
      );
    } catch {
      return false;
    }
  }
}
