import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const repositoryRoot = resolve(import.meta.dirname, "../../..");

function source(path: string): string {
  return readFileSync(resolve(repositoryRoot, path), "utf8");
}

function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

describe("CW-005A Partner durable Blue/Green deployment static gate", () => {
  it("preserves the reviewed BLUE compose and Caddy configuration byte for byte", () => {
    expect(sha256(source("infra/staging/partner-mock-compose.yml")))
      .toBe("22055992d959a996beb6c935f8bbf12c186def225e1027bbb18a445a13de464b");
    expect(sha256(source("infra/staging/Caddyfile")))
      .toBe("0233d33d5f9f0f3d61fb185f966ef290e411173fe710c103494bcd4bae82bb5e");
  });

  it("defines an isolated GREEN service without build or public upstream exposure", () => {
    const green = source("infra/staging/partner-mock-green-compose.yml");
    expect(green).toContain("name: omnicommerce-cw005a-partner-mock-green");
    expect(green).toContain("partner-mock-green:");
    expect(green).toContain("image: ${CW005A_PARTNER_GREEN_IMAGE:?required immutable Green image tag}");
    expect(green).toContain("user: node");
    expect(green).not.toMatch(/^\s+build:/mu);
    expect(green).not.toMatch(/^\s+caddy:/mu);
    expect(green).not.toContain("CW005A_PARTNER_BOOTSTRAP_PATH");
    expect(green).toContain('"127.0.0.1:4301:4300"');
    expect(green).not.toContain('"80:80"');
    expect(green).not.toContain('"443:443"');
    expect(green).toContain("CW005A_PARTNER_STATE_PATH: /var/lib/cw005a-partner/state/state.json");
    expect(green).toContain("partner-green-state:/var/lib/cw005a-partner/state");
    expect(green).toContain("name: omnicommerce-cw005a-partner-green-state");
    expect(green).toContain("external: true");
    expect(green).toContain("name: omnicommerce-cw005a-partner-mock_default");
  });

  it("pins the one-time canonical bootstrap by content hash and a read-only mount", () => {
    const canonical = source("infra/staging/partner-canonical-bootstrap.json");
    const bootstrap = source("infra/staging/partner-mock-green-bootstrap.override.yml");
    const canonicalSha256 = sha256(canonical);
    expect(canonicalSha256)
      .toBe("3bd3f3afaa1e8151a13042c3715f3f9c0840a09852a49f8fcae6a13463319a17");
    expect(JSON.parse(canonical)).toEqual({
      schemaVersion: 1,
      nextSequence: 1,
      assignments: {},
      receipts: []
    });
    expect(bootstrap).toContain(`CW005A_PARTNER_BOOTSTRAP_SHA256: ${canonicalSha256}`);
    expect(bootstrap).toContain(
      "./partner-canonical-bootstrap.json:/run/cw005a-partner-bootstrap/canonical.json:ro"
    );
  });

  it("prepares an explicit config-only cutover while leaving BLUE as the default", () => {
    const blueCaddy = source("infra/staging/Caddyfile");
    const greenCaddy = source("infra/staging/Caddyfile.green");
    const cutover = source("infra/staging/partner-mock-caddy-green-cutover.override.yml");
    expect(blueCaddy).toContain("reverse_proxy partner-mock:4300");
    expect(blueCaddy).not.toContain("partner-mock-green");
    expect(greenCaddy).toContain("reverse_proxy partner-mock-green:4300");
    expect(greenCaddy).not.toMatch(/reverse_proxy partner-mock:4300/u);
    expect(cutover).toContain("volumes: !override");
    expect(cutover).toContain("depends_on: !reset {}");
    expect(cutover).toContain("./Caddyfile.green:/etc/caddy/Caddyfile:ro");
    expect(cutover).not.toMatch(/^\s{2}partner-mock(?:-green)?:/mu);
  });

  it("runs the container as node with a private writable state directory", () => {
    const dockerfile = source("apps/staging-partner-mock/Dockerfile");
    expect(dockerfile).toContain("mkdir -p /var/lib/cw005a-partner/state");
    expect(dockerfile).toContain("chown node:node /var/lib/cw005a-partner/state");
    expect(dockerfile).toContain("chmod 0700 /var/lib/cw005a-partner/state");
    expect(dockerfile.indexOf("chmod 0700 /var/lib/cw005a-partner/state"))
      .toBeLessThan(dockerfile.indexOf("USER node"));
  });
});
