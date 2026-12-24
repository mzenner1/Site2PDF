import { lookup } from "node:dns/promises";
import { BlockList, isIP } from "node:net";

/** Returns why an address must not be visited, or undefined if it is fine. */
export type AddressCheck = (url: string) => Promise<string | undefined>;

export const PRIVATE_ADDRESS_ERROR =
  "This address is on a private or local network. Set ALLOW_PRIVATE_NETWORK=true to allow that.";

export const allowAnyAddress: AddressCheck = () => Promise.resolve(undefined);

/** Refuses hosts that resolve to loopback, private, link-local, or other reserved addresses. */
export const refusePrivateAddresses: AddressCheck = async (url) => {
  const host = new URL(url).hostname.replace(/^\[|\]$/g, "");
  if (isIP(host)) return isPublicAddress(host) ? undefined : PRIVATE_ADDRESS_ERROR;
  let addresses;
  try {
    addresses = await lookup(host, { all: true });
  } catch {
    // The host does not resolve. The browser reports that in the usual way.
    return undefined;
  }
  return addresses.every(({ address }) => isPublicAddress(address)) ? undefined : PRIVATE_ADDRESS_ERROR;
};

const reserved = new BlockList();
for (const range of [
  "0.0.0.0/8", // this network
  "10.0.0.0/8", // private
  "100.64.0.0/10", // carrier NAT
  "127.0.0.0/8", // loopback
  "169.254.0.0/16", // link-local, including cloud metadata
  "172.16.0.0/12", // private
  "192.0.0.0/24", // protocol assignments
  "192.0.2.0/24", // documentation
  "192.88.99.0/24", // old 6to4 relays
  "192.168.0.0/16", // private
  "198.18.0.0/15", // benchmarking
  "198.51.100.0/24", // documentation
  "203.0.113.0/24", // documentation
  "224.0.0.0/4", // multicast
  "240.0.0.0/4", // reserved and broadcast
]) {
  const [network = "", bits] = range.split("/");
  reserved.addSubnet(network, Number(bits), "ipv4");
}

// Only 2000::/3 is public IPv6 space. These parts of it are not, or can wrap an IPv4 address.
const publicIPv6 = new BlockList();
publicIPv6.addSubnet("2000::", 3, "ipv6");
const reservedIPv6 = new BlockList();
reservedIPv6.addSubnet("2001::", 23, "ipv6"); // protocol assignments, including Teredo
reservedIPv6.addSubnet("2001:db8::", 32, "ipv6"); // documentation
reservedIPv6.addSubnet("2002::", 16, "ipv6"); // 6to4
reservedIPv6.addSubnet("3fff::", 20, "ipv6"); // documentation

export function isPublicAddress(address: string): boolean {
  if (isIP(address) === 4) return !reserved.check(address, "ipv4");
  const ip = address.split("%", 1)[0] ?? "";
  // This also leaves out IPv4 addresses written as IPv6, such as ::ffff:127.0.0.1.
  return publicIPv6.check(ip, "ipv6") && !reservedIPv6.check(ip, "ipv6");
}
