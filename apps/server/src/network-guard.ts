/**
 * Destination checks for outbound requests to user-supplied hosts (#189).
 *
 * Web-push endpoints are chosen by the subscriber, so a signed-in account can
 * point them at an internal service and use the BFF as a probe. Only public
 * unicast addresses are allowed; loopback, private, link-local, multicast and
 * documentation ranges are refused. Resolution happens before the request and
 * every resolved address must qualify (a mixed answer fails closed).
 */
import { lookup } from "node:dns/promises"
import { isIP } from "node:net"

/** Resolves one host name to all of its addresses; injectable for tests. */
export type ResolveHost = (host: string) => Promise<readonly string[]>

export const defaultResolveHost: ResolveHost = async (host) => {
  const rows = await lookup(host, { all: true, verbatim: true })
  return rows.map((row) => row.address)
}

function ipv4IsPublic(address: string): boolean {
  const parts = address.split(".").map(Number)
  if (parts.length !== 4) return false
  if (parts.some((part) => !Number.isInteger(part) || part < 0 || part > 255)) return false
  const [a = -1, b = -1, c = -1] = parts
  if (a === 0 || a === 10 || a === 127) return false
  if (a === 100 && b >= 64 && b <= 127) return false
  if (a === 169 && b === 254) return false
  if (a === 172 && b >= 16 && b <= 31) return false
  if (a === 192 && b === 168) return false
  if (a === 192 && b === 0 && (c === 0 || c === 2)) return false
  if (a === 198 && (b === 18 || b === 19)) return false
  if (a === 198 && b === 51 && c === 100) return false
  if (a === 203 && b === 0 && c === 113) return false
  if (a >= 224) return false
  return true
}

/** The eight 16-bit groups of an IPv6 address, or null. */
function ipv6Groups(address: string): number[] | null {
  const value = address.toLowerCase().split("%")[0] ?? ""
  const halves = value.split("::")
  if (halves.length > 2) return null
  const parse = (part: string): number[] | null => {
    if (part === "") return []
    const groups: number[] = []
    const items = part.split(":")
    for (let index = 0; index < items.length; index += 1) {
      const item = items[index] ?? ""
      if (item.includes(".")) {
        const v4 = item.split(".").map(Number)
        if (
          index !== items.length - 1 ||
          v4.length !== 4 ||
          v4.some((octet) => !Number.isInteger(octet) || octet < 0 || octet > 255)
        ) {
          return null
        }
        groups.push(((v4[0] ?? 0) << 8) | (v4[1] ?? 0), ((v4[2] ?? 0) << 8) | (v4[3] ?? 0))
      } else {
        if (!/^[0-9a-f]{1,4}$/.test(item)) return null
        groups.push(Number.parseInt(item, 16))
      }
    }
    return groups
  }
  const head = parse(halves[0] ?? "")
  const tail = halves.length === 2 ? parse(halves[1] ?? "") : []
  if (!head || !tail) return null
  const missing = 8 - head.length - tail.length
  if (missing < 0 || (halves.length === 1 && missing !== 0)) return null
  return [...head, ...Array<number>(missing).fill(0), ...tail]
}

function ipv6IsPublic(address: string): boolean {
  const groups = ipv6Groups(address)
  if (!groups) return false
  const [g0 = 0, g1 = 0, g2 = 0, g3 = 0, g4 = 0, g5 = 0, g6 = 0, g7 = 0] = groups
  const dotted = (hi: number, lo: number) =>
    `${hi >> 8}.${hi & 0xff}.${lo >> 8}.${lo & 0xff}`
  // Binary classification, not string matching: `::ffff:7f00:1` and
  // `::ffff:127.0.0.1` are the same peer.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0xffff) {
    return ipv4IsPublic(dotted(g6, g7))
  }
  // IPv4-compatible (deprecated) `::a.b.c.d`, except `::` and `::1`.
  if (g0 === 0 && g1 === 0 && g2 === 0 && g3 === 0 && g4 === 0 && g5 === 0) {
    if (g6 === 0 && g7 <= 1) return false
    return ipv4IsPublic(dotted(g6, g7))
  }
  if ((g0 & 0xfe00) === 0xfc00) return false // fc00::/7 unique local
  if ((g0 & 0xffc0) === 0xfe80) return false // fe80::/10 link local
  if ((g0 & 0xff00) === 0xff00) return false // multicast
  if (g0 === 0x2001 && g1 === 0x0db8) return false // documentation
  if (g0 === 0x0064 && g1 === 0xff9b) return false // NAT64
  if (g0 === 0x2002) return false // 6to4
  return true
}

/** True only for a public unicast address (IPv4 or IPv6). */
export function isPublicIpAddress(address: string): boolean {
  const version = isIP(address.trim())
  if (version === 4) return ipv4IsPublic(address.trim())
  if (version === 6) return ipv6IsPublic(address.trim())
  return false
}

/**
 * Validates an outbound endpoint and returns its URL. Throws on a non-https
 * URL, embedded credentials, an unresolvable host or any non-public address.
 */
export async function assertPublicEndpoint(
  endpoint: string,
  resolve: ResolveHost = defaultResolveHost,
): Promise<URL> {
  return (await resolvePublicEndpoint(endpoint, resolve)).url
}

/**
 * Validates an endpoint and returns the addresses it was validated against.
 * A caller that connects must pin one of these into its transport: resolving
 * again would reopen the DNS-rebinding window this check exists to close.
 */
export async function resolvePublicEndpoint(
  endpoint: string,
  resolve: ResolveHost = defaultResolveHost,
): Promise<{ url: URL; addresses: readonly string[] }> {
  const url = new URL(endpoint)
  if (url.protocol !== "https:") throw new Error("endpoint must use https")
  if (url.username || url.password) throw new Error("endpoint must not embed credentials")
  const host = url.hostname.replace(/^\[|\]$/g, "")
  const literal = isIP(host)
  const addresses = literal ? [host] : await resolve(host)
  if (addresses.length === 0) throw new Error("endpoint host did not resolve")
  for (const address of addresses) {
    if (!isPublicIpAddress(address)) throw new Error("endpoint host is not a public address")
  }
  return { url, addresses }
}
