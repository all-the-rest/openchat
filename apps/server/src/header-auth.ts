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
import { MAX_EMAIL_LENGTH, isValidEmail } from "./account-email"
import { MAX_EXTERNAL_ID_LENGTH, isValidExternalId } from "./external-id"

export const DEFAULT_IDENTITY_HEADER = "x-authentik-uid"
/**
 * The only identity header the gate handles: Caddy strips it from the client
 * and copies the authenticated value. In header mode any other name would be
 * read from a client-supplied header (an auth bypass), so boot fails instead.
 */
export function requireGateIdentityHeader(value: string): void {
  if (value !== DEFAULT_IDENTITY_HEADER) {
    throw new Error(
      `AUTH_IDENTITY_HEADER=${value} is not handled by the gate; header mode reads only ${DEFAULT_IDENTITY_HEADER} (Caddy strips and copies the X-Authentik-* set)`,
    )
  }
}
/** Long enough for a hashed uid plus a prefix, short enough to bound memory. */
export const MAX_IDENTITY_VALUE_BYTES = MAX_EXTERNAL_ID_LENGTH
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
  // Trusting every peer must not be one typo away; the proxy is one address.
  if (network.prefix === 0) {
    throw new Error("AUTH_HEADER_TRUSTED_PROXY must not have prefix /0 (that trusts every peer)")
  }
  const address = value.split("/")[0] ?? ""
  // Always spell the prefix: a bare IP becomes /32 or /128, so one config
  // string has one canonical form for logs and comparisons.
  return `${address}/${network.prefix}`
}

/**
 * Header mode trusts exactly one peer: Caddy's direct address on the shared
 * network. A wider CIDR would trust anything else in that range (a neighbouring
 * container, a misconfigured network), so boot refuses anything but a host.
 */
export function requireHostPrefix(cidr: string): void {
  const network = parseNetwork(cidr)
  // The prefix is family-specific: /32 is one IPv4 host, but an IPv6 /32 is a
  // whole network. Accepting either number for either family would trust far
  // more than the one proxy socket.
  const hostPrefix = network === null ? -1 : network.version === 4 ? 32 : 128
  if (network === null || network.prefix !== hostPrefix) {
    throw new Error(
      `AUTH_HEADER_TRUSTED_PROXY must be a single host address (/32 for IPv4, /128 for IPv6) when AUTH_MODE=header, got ${cidr}`,
    )
  }
}

/**
 * `::ffff:a.b.c.d` and `a.b.c.d` are the same peer: a dual-stack Docker socket
 * may report either form, so both sides are compared in one family instead of
 * failing closed on a technicality.
 */
function mappedToIpv4(address: IpAddress): IpAddress {
  if (address.version !== 6 || address.bits >> 32n !== 0xffffn) return address
  return { version: 4, bits: address.bits & 0xffffffffn }
}

/** Same normalization for a network: only a mapped range of /96 or longer. */
function normalizeNetwork(network: Network): Network {
  if (network.version !== 6 || network.prefix < 96) return network
  const address = mappedToIpv4({ version: 6, bits: network.network })
  if (address.version !== 4) return network
  return { version: 4, network: address.bits, prefix: network.prefix - 96 }
}

/** Whether the DIRECT socket peer is inside the configured proxy network. */
export function isTrustedProxy(remoteAddress: string | undefined, cidr: string): boolean {
  if (!remoteAddress) return false
  const parsed = parseNetwork(cidr)
  if (!parsed) return false
  const expected = normalizeNetwork(parsed)
  // A /0 entry is refused at boot; refusing it here too keeps a hand-built
  // settings object from trusting everyone.
  if (expected.prefix === 0) return false
  const rawPeer = parseIp(remoteAddress)
  if (!rawPeer) return false
  const peer = mappedToIpv4(rawPeer)
  if (peer.version !== expected.version) return false
  const width = peer.version === 4 ? 32 : 128
  const mask =
    (~0n << BigInt(width - expected.prefix)) & ((1n << BigInt(width)) - 1n)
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
  // One shared alphabet with the store and OPENCHAT_ADMIN_EXTERNAL_ID: a value
  // the store could never hold must not authenticate either.
  if (!isValidExternalId(value)) return null
  return value
}

/**
 * The gate's group claim (#204). Authentik's proxy outpost sends the user's
 * groups as one comma-separated header; Caddy strips the client value and
 * copies only the outpost's. It is authorization data for the signup gate,
 * never identity and never a role source.
 */
export const GROUPS_HEADER = "x-authentik-groups"
/** A real user has a handful of groups; these caps bound a huge header. */
export const MAX_GROUPS = 64
export const MAX_GROUP_NAME_LENGTH = 128
export const MAX_GROUPS_HEADER_BYTES = 8192

/**
 * Splits the configured `AUTH_SIGNUP_GROUP` value into group names. The loader
 * has already rejected control bytes and empty entries; this only normalizes
 * whitespace around each name.
 */
export function signupGroupNames(value: string): string[] {
  return value
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry !== "")
}

/**
 * The user's groups, under the same trust boundary as the identity: only when
 * the DIRECT socket peer is the proxy. Malformed entries are dropped and the
 * list is bounded, so a forged or oversized header can never turn into a
 * matching group. An untrusted peer reads as no groups.
 */
export function readTrustedGroups(
  request: Request,
  settings: TrustedHeaderSettings,
  remoteAddress?: string,
): string[] {
  if (!isTrustedProxy(remoteAddress, settings.trustedProxy)) return []
  const raw = request.headers.get(GROUPS_HEADER)
  if (raw === null || raw.length > MAX_GROUPS_HEADER_BYTES) return []
  const groups: string[] = []
  for (const entry of raw.split(",")) {
    if (groups.length >= MAX_GROUPS) break
    const name = entry.trim()
    if (name === "" || name.length > MAX_GROUP_NAME_LENGTH) continue
    if (/[\u0000-\u001f\u007f]/.test(name)) continue
    groups.push(name)
  }
  return groups
}

/**
 * The first configured group the user actually belongs to, or null. Exact and
 * case-sensitive: Authentik group names are, and a near-match must not grant
 * an account.
 */
export function matchedSignupGroup(
  groups: readonly string[],
  configured: readonly string[],
): string | null {
  for (const name of configured) {
    if (groups.includes(name)) return name
  }
  return null
}

/**
 * `X-Authentik-Email` from the trusted gate only, when it is one valid address.
 * It is a convenience for the created account's login name, never identity:
 * an invalid or untrusted value is simply absent.
 */
export function readTrustedEmail(
  request: Request,
  settings: TrustedHeaderSettings,
  remoteAddress?: string,
): string | undefined {
  if (!isTrustedProxy(remoteAddress, settings.trustedProxy)) return undefined
  const value = request.headers.get("x-authentik-email")?.trim()
  if (!value || value.length > MAX_EMAIL_LENGTH || !isValidEmail(value)) return undefined
  return value
}

/** Display headers the gate copies for the UI; never identity keys (#197). */
const DISPLAY_HEADERS = ["x-authentik-username", "x-authentik-email"] as const
/** A name is shown in one line of UI; bound it and reject control bytes. */
const MAX_DISPLAY_LENGTH = 128

/**
 * The human-readable Authentik name, read under the same trust boundary as the
 * identity: only when the direct peer is the proxy. A forged display header
 * changes nothing about which account is resolved.
 */
export function readTrustedDisplayName(
  request: Request,
  settings: TrustedHeaderSettings,
  remoteAddress?: string,
): string | undefined {
  if (!isTrustedProxy(remoteAddress, settings.trustedProxy)) return undefined
  for (const name of DISPLAY_HEADERS) {
    const value = request.headers.get(name)?.trim()
    if (!value || value.length > MAX_DISPLAY_LENGTH) continue
    if (/[\u0000-\u001f\u007f]/.test(value)) continue
    return value
  }
  return undefined
}
