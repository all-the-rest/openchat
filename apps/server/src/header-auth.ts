/**
 * Browser-identity header mode (#112).
 *
 * In header mode the BFF has no credential of its own: Caddy's forward_auth
 * gate authenticates the browser and copies one stable, hashed identifier.
 * This module owns the three pieces that make that trust boundary safe:
 *
 *   1. strict parsing of the configured header name / trusted proxy / logout
 *      URL at boot (a typo must fail closed, never widen the boundary);
 *   2. a direct-peer CIDR check against the socket address the node adapter
 *      supplies — `X-Forwarded-For` is deliberately never consulted;
 *   3. extraction of one bounded identity value from that trusted request.
 *
 * `X-Authentik-Uid` is a stable HASHED identifier (the closest thing to the
 * Authentik sub that is on the wire). `X-Authentik-Username`/`-Email` are
 * display metadata only; they are copied by the gate for the UI but never key
 * an account.
 */
import { isIP } from "node:net"

export const DEFAULT_IDENTITY_HEADER = "x-authentik-uid"
/** Long enough for a hashed uid plus a prefix, short enough to bound memory. */
export const MAX_IDENTITY_VALUE_BYTES = 256
const MAX_HEADER_NAME_BYTES = 64

/** Name of a single lowercase HTTP header token. */
export function parseIdentityHeader(raw: string | undefined): string {
  const value = (raw ?? "").trim()
  if (value === "") return DEFAULT_IDENTITY_HEADER
  if (
    value.length > MAX_HEADER_NAME_BYTES ||
    !/^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/.test(value)
  ) {
    throw new Error("AUTH_IDENTITY_HEADER must be a lowercase HTTP header name")
  }
  return value
}

interface IpAddress {
  version: 4 | 6
  bits: bigint
}

/** Expands an IPv6 address into a 128-bit integer; returns null on any typo. */
function parseIpv6(input: string): bigint | null {
  let value = input.toLowerCase()
  // An embedded IPv4 tail becomes two hextets (e.g. ::ffff:192.0.2.1).
  const ipv4Tail = /(\d{1,3}(?:\.\d{1,3}){3})$/.exec(value)
  if (ipv4Tail) {
    const octets = ipv4Tail[1]?.split(".") ?? []
    if (octets.length !== 4 || octets.some((part) => Number(part) > 255)) return null
    const high = (Number(octets[0]) << 8) | Number(octets[1])
    const low = (Number(octets[2]) << 8) | Number(octets[3])
    value = `${value.slice(0, ipv4Tail.index)}${high.toString(16)}:${low.toString(16)}`
  }
  const halves = value.split("::")
  if (halves.length > 2) return null
  const parse = (part: string): number[] | null => {
    if (part === "") return []
    const groups: number[] = []
    for (const group of part.split(":")) {
      if (!/^[0-9a-f]{1,4}$/.test(group)) return null
      groups.push(Number.parseInt(group, 16))
    }
    return groups
  }
  const left = parse(halves[0] ?? "")
  const right = parse(halves[1] ?? "")
  if (!left || !right) return null
  const missing = halves.length === 2 ? 8 - left.length - right.length : 0
  if (missing < 0) return null
  if (halves.length === 1 && left.length !== 8) return null
  const groups = [...left, ...Array.from({ length: missing }, () => 0), ...right]
  if (groups.length !== 8) return null
  let bits = 0n
  for (const group of groups) bits = (bits << 16n) | BigInt(group)
  return bits
}

function parseIp(input: string): IpAddress | null {
  const value = input.trim()
  const version = isIP(value)
  if (version === 4) {
    const octets = value.split(".")
    if (octets.length !== 4) return null
    let bits = 0n
    for (const octet of octets) {
      if (!/^\d{1,3}$/.test(octet) || Number(octet) > 255) return null
      bits = (bits << 8n) | BigInt(Number(octet))
    }
    return { version: 4, bits }
  }
  if (version === 6) {
    const bits = parseIpv6(value)
    return bits === null ? null : { version: 6, bits }
  }
  return null
}

interface Network {
  version: 4 | 6
  network: bigint
  prefix: number
}

function parseNetwork(value: string): Network | null {
  const parts = value.split("/")
  if (parts.length > 2) return null
  const address = parseIp(parts[0] ?? "")
  if (!address) return null
  const width = address.version === 4 ? 32 : 128
  const prefixText = parts[1]
  const prefix = prefixText === undefined ? width : Number(prefixText)
  if (prefixText !== undefined && !/^\d+$/.test(prefixText)) return null
  if (prefix < 0 || prefix > width) return null
  const mask = prefix === 0 ? 0n : (~0n << BigInt(width - prefix)) & ((1n << BigInt(width)) - 1n)
  return { version: address.version, network: address.bits & mask, prefix }
}

/**
 * A plain IP is normalized to /32 or /128. The value is stored for the boot
 * warning and the per-request check; it is never logged from a value supplied
 * by a client.
 */
export function parseTrustedProxy(raw: string | undefined): string {
  const value = (raw ?? "").trim()
  const network = parseNetwork(value)
  if (!network) {
    throw new Error("AUTH_HEADER_TRUSTED_PROXY must be an IP address or CIDR")
  }
  const address = value.split("/")[0] ?? ""
  const width = network.version === 4 ? 32 : 128
  // Always spell the prefix: a bare IP becomes /32 or /128, so one config
  // string has one canonical form for logs and comparisons.
  return `${address}/${network.prefix}`
}

/** Whether the DIRECT socket peer is inside the configured proxy network. */
export function isTrustedProxy(remoteAddress: string | undefined, cidr: string): boolean {
  if (!remoteAddress) return false
  let expected: Network | null
  try {
    expected = parseNetwork(cidr)
  } catch {
    return false
  }
  if (!expected) return false
  const peer = parseIp(remoteAddress)
  if (!peer || peer.version !== expected.version) return false
  const width = peer.version === 4 ? 32 : 128
  const mask =
    expected.prefix === 0
      ? 0n
      : (~0n << BigInt(width - expected.prefix)) & ((1n << BigInt(width)) - 1n)
  return (peer.bits & mask) === expected.network
}

/** Absolute https URL used to end the Authentik session on logout. */
export function parseEndSessionUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim()
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("AUTHENTIK_END_SESSION_URL must be an absolute https URL")
  }
  if (url.protocol !== "https:") {
    throw new Error("AUTHENTIK_END_SESSION_URL must use https")
  }
  if (url.username || url.password) {
    throw new Error("AUTHENTIK_END_SESSION_URL must not embed credentials")
  }
  return url.href
}

export interface TrustedHeaderSettings {
  identityHeader: string
  trustedProxy: string
}

/**
 * The one identity source: the configured header, read only when the direct
 * socket peer is the trusted proxy. Trims, bounds and rejects control bytes and
 * comma-joined values, so a smuggled second identity can never authenticate.
 * Returns null on every shape it does not recognize — callers answer 401.
 */
export function readTrustedIdentity(
  request: Request,
  settings: TrustedHeaderSettings,
  remoteAddress?: string,
): string | null {
  if (!isTrustedProxy(remoteAddress, settings.trustedProxy)) return null
  const raw = request.headers.get(settings.identityHeader)
  if (raw === null) return null
  const value = raw.trim()
  if (!value || value.length > MAX_IDENTITY_VALUE_BYTES) return null
  if (/[\u0000-\u001f\u007f]/.test(value) || value.includes(",")) return null
  return value
}
