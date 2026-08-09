import { describe, expect, it } from "vitest";

import { resolveAndValidateHost, type ExecutionDnsResolver, type ResolvedAddress } from "./dns-policy.js";

const resolver = (addresses: ResolvedAddress[]): ExecutionDnsResolver => ({ resolve: () => Promise.resolve(addresses) });

describe("CW-004F-D2B DNS policy", () => {
  it.each(["127.0.0.1", "10.0.0.1", "169.254.169.254", "192.168.1.1", "100.64.0.1", "0.1.2.3", "192.0.2.1", "198.51.100.1", "203.0.113.1"])("rejects unsafe IPv4 %s", async (address) => { await expect(resolveAndValidateHost(resolver([{ address, family: 4 }]), "api.partner.example")).rejects.toMatchObject({ code: "DNS_UNSAFE_ADDRESS" }); });
  it.each(["::1", "::", "fc00::1", "fe80::1", "2001:db8::1", "ff00::1", "::ffff:127.0.0.1"])("rejects unsafe IPv6 %s", async (address) => { await expect(resolveAndValidateHost(resolver([{ address, family: 6 }]), "api.partner.example")).rejects.toMatchObject({ code: "DNS_UNSAFE_ADDRESS" }); });
  it("accepts public-only results and selects deterministically", async () => { await expect(resolveAndValidateHost(resolver([{ address: "9.9.9.9", family: 4 }, { address: "8.8.8.8", family: 4 }]), "api.partner.example")).resolves.toEqual({ address: "8.8.8.8", family: 4 }); });
  it("fails closed for a mixed safe/unsafe set", async () => { await expect(resolveAndValidateHost(resolver([{ address: "8.8.8.8", family: 4 }, { address: "127.0.0.1", family: 4 }]), "api.partner.example")).rejects.toMatchObject({ code: "DNS_UNSAFE_ADDRESS" }); });
  it("fails closed for empty and resolver-error results", async () => { await expect(resolveAndValidateHost(resolver([]), "api.partner.example")).rejects.toMatchObject({ code: "DNS_RESOLUTION_FAILED" }); await expect(resolveAndValidateHost({ resolve: () => Promise.reject(new Error("private diagnostic")) }, "api.partner.example")).rejects.toMatchObject({ code: "DNS_RESOLUTION_FAILED" }); });
});
