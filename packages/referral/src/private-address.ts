import { BlockList, isIP } from "node:net";

const blocked = new BlockList();
for (const [network, prefix] of [
  ["0.0.0.0", 8],
  ["10.0.0.0", 8],
  ["100.64.0.0", 10],
  ["127.0.0.0", 8],
  ["169.254.0.0", 16],
  ["172.16.0.0", 12],
  ["192.0.0.0", 24],
  ["192.168.0.0", 16],
  ["198.18.0.0", 15],
  ["224.0.0.0", 4],
  ["240.0.0.0", 4],
] as const)
  blocked.addSubnet(network, prefix, "ipv4");
// IPv6 ranges that are not public, or that carry an IPv4 address that is
// not checked: IPv4-compatible and -translated, local-use NAT64, Teredo, and
// site-local. The BlockList checks an IPv4-mapped address against the IPv4
// ranges itself; `isPrivateAddress` checks the IPv4 address inside NAT64 and
// 6to4 addresses.
for (const [network, prefix] of [
  ["::", 96],
  ["::ffff:0:0:0", 96],
  ["64:ff9b:1::", 48],
  ["2001::", 32],
  ["fc00::", 7],
  ["fe80::", 10],
  ["fec0::", 10],
  ["ff00::", 8],
] as const)
  blocked.addSubnet(network, prefix, "ipv6");

/**
 * The IPv4 addresses that IPv6 prefixes carry: NAT64 (`64:ff9b::/96`, in
 * groups 6 and 7) and 6to4 (`2002::/16`, in groups 1 and 2). On an IPv6-only
 * network, DNS64 answers with NAT64 addresses for every public IPv4 host.
 */
const ipv4Carriers = [
  { network: "64:ff9b::", prefix: 96, group: 6 },
  { network: "2002::", prefix: 16, group: 1 },
].map(({ network, prefix, group }) => {
  const list = new BlockList();
  list.addSubnet(network, prefix, "ipv6");
  return { list, group };
});

/** The eight 16-bit groups of a valid IPv6 address. */
function ipv6Groups(address: string) {
  const dotted = /:(\d+\.\d+\.\d+\.\d+)$/.exec(address)?.[1];
  let text = address;
  if (dotted) {
    const [a = 0, b = 0, c = 0, d = 0] = dotted.split(".").map(Number);
    text = `${address.slice(0, -dotted.length)}${((a << 8) | b).toString(16)}:${((c << 8) | d).toString(16)}`;
  }
  const parse = (part = "") =>
    part ? part.split(":").map((group) => parseInt(group, 16)) : [];
  const [head, tail] = text.split("::");
  const left = parse(head);
  const right = parse(tail);
  return [
    ...left,
    ...Array<number>(8 - left.length - right.length).fill(0),
    ...right,
  ];
}

/** Whether an address is private, loopback, link-local, or otherwise not public. */
export function isPrivateAddress(address: string): boolean {
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(address)?.[1];
  if (mapped) return blocked.check(mapped, "ipv4");
  const family = isIP(address);
  if (family === 0) return true;
  if (family === 4) return blocked.check(address, "ipv4");
  const carrier = ipv4Carriers.find(({ list }) => list.check(address, "ipv6"));
  if (carrier) {
    const groups = ipv6Groups(address);
    const high = groups[carrier.group] ?? 0;
    const low = groups[carrier.group + 1] ?? 0;
    return isPrivateAddress(
      `${high >> 8}.${high & 255}.${low >> 8}.${low & 255}`,
    );
  }
  return blocked.check(address, "ipv6");
}
