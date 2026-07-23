import { describe, expect, it } from "vitest";

import { PasswordService } from "./password.service.js";

describe("PasswordService", () => {
  const passwords = new PasswordService();

  it("hashes passwords with Argon2id and never embeds plaintext", async () => {
    const plaintext = "correct horse battery staple";
    const passwordHash = await passwords.hashPassword(plaintext);

    expect(passwordHash).toMatch(/^\$argon2id\$/u);
    expect(passwordHash).not.toContain(plaintext);
    await expect(
      passwords.verifyPassword(plaintext, passwordHash)
    ).resolves.toBe(true);
    await expect(
      passwords.verifyPassword("incorrect password", passwordHash)
    ).resolves.toBe(false);
  });

  it("performs dummy verification for accounts without a hash", async () => {
    await expect(
      passwords.verifyPassword("not-a-real-password", null)
    ).resolves.toBe(false);
  });

  it("rejects weak provisioning passwords", async () => {
    await expect(passwords.hashPassword("too-short")).rejects.toThrow(
      "between 12 and 1024"
    );
  });
});
