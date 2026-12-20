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

function ipv6IsPublic(address: string): boolean {
  const value = address.toLowerCase()
  const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value)
  if (mapped?.[1]) return ipv4IsPublic(mapped[1])
  if (value === "::" || value === "::1") return false
  if (/^f[cd]/.test(value)) return false // fc00::/7 unique local
  if (/^fe[89ab]/.test(value)) return false // fe80::/10 link local
  if (/^ff/.test(value)) return false // multicast
  if (/^2001:db8/.test(value)) return false // documentation
  if (/^64:ff9b/.test(value)) return false // NAT64
  if (/^2002/.test(value)) return false // 6to4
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
  return url
}
