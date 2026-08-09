import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

export interface ResolvedAddress { address: string; family: 4 | 6 }
export interface ExecutionDnsResolver { resolve(host: string): Promise<ResolvedAddress[]> }
export type ValidatedDnsAddress = ResolvedAddress;

export class DnsPolicyError extends Error { constructor(readonly code: "DNS_RESOLUTION_FAILED" | "DNS_UNSAFE_ADDRESS", message: string) { super(message); this.name = "DnsPolicyError"; } }

const BLOCKED_IPV4 = new BlockList();
const BLOCKED_IPV6 = new BlockList();
for (const [network, prefix] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const) BLOCKED_IPV4.addSubnet(network, prefix, "ipv4");
for (const [network, prefix] of [["::", 128], ["::1", 128], ["::ffff:0:0", 96], ["fc00::", 7], ["fe80::", 10], ["ff00::", 8], ["2001:db8::", 32]] as const) BLOCKED_IPV6.addSubnet(network, prefix, "ipv6");

export class NodeExecutionDnsResolver implements ExecutionDnsResolver {
  async resolve(host: string): Promise<ResolvedAddress[]> { const rows = await lookup(host, { all: true, verbatim: true }); return rows.map(({ address, family }) => ({ address, family: family as 4 | 6 })); }
}

function unsafe(value: ResolvedAddress): boolean { return isIP(value.address) !== value.family || (value.family === 4 ? BLOCKED_IPV4.check(value.address, "ipv4") : BLOCKED_IPV6.check(value.address, "ipv6")); }

export async function resolveAndValidateHost(resolver: ExecutionDnsResolver, host: string): Promise<ValidatedDnsAddress> {
  let addresses: ResolvedAddress[];
  try { addresses = await resolver.resolve(host); } catch { throw new DnsPolicyError("DNS_RESOLUTION_FAILED", "The execution host could not be resolved."); }
  if (addresses.length === 0) throw new DnsPolicyError("DNS_RESOLUTION_FAILED", "The execution host returned no addresses.");
  if (addresses.some(unsafe)) throw new DnsPolicyError("DNS_UNSAFE_ADDRESS", "The execution host returned an unsafe address set.");
  return [...addresses].sort((left, right) => left.family - right.family || left.address.localeCompare(right.address))[0]!;
}
