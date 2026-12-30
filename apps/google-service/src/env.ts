import { readFileSync, statSync } from "node:fs"
import { resolveImportTokenFile, resolveTokenFile } from "./paths"
import { DEFAULT_TIME_ZONE, isValidTimeZone } from "./time"

/**
 * Configuration of the Google service (#106), read once at boot.
 *
 * Secrets are accepted from the environment (compose passes them from the
 * host `.env`) or from a 0600 file on the dedicated `google-data` volume.
 * Every refusal names the variable, never the value. The service fails
 * closed: a missing key, a wrong-length key, a half-configured client pair or
 * a group/other-readable client file stops the boot. The one deliberate
 * exception is a wholly absent Web client pair (#288): the service then boots
 * degraded as `not_configured` so the BFF/UI can show the admin setup guide
 * instead of a crash-looping sidecar behind a generic load error.
 */
export interface GoogleServiceEnv {
  PORT: number
  /** MCP listener (Gmail + Calendar paths); always authenticated. */
  MCP_PORT: number
  /** Per-path MCP bearers; Hans presents them, the seed writes the same values. */
  GMAIL_MCP_TOKEN: string
  CALENDAR_MCP_TOKEN: string
  /** Token key, exactly 32 bytes. */
  TOKEN_KEY: Buffer
  /** Encrypted token file (created 0600 by the service). */
  TOKEN_FILE: string
  CLIENT_ID: string
  CLIENT_SECRET: string
  /** Without a Web client, Web grants read `not_configured`; Desktop imports retain state (#288). */
  CONFIGURED: boolean
  /** Desktop OAuth client for imported (CLI-consent) refresh tokens; pair or null. */
  DESKTOP_CLIENT_ID: string | null
  DESKTOP_CLIENT_SECRET: string | null
  /** Pending single-use import token (CLI fallback), 0600 on google-data. */
  IMPORT_TOKEN_FILE: string
  /** Exact origins the BFF callback may live on. */
  ALLOWED_ORIGINS: string[]
  /** Bearer the BFF presents on `/internal/google/*`. */
  INTERNAL_TOKEN: string
  HTTP_TIMEOUT_MS: number
  STATE_TTL_MS: number
  REFRESH_SKEW_MS: number
  PRODUCTION: boolean
  /** `send_email` may call Gmail directly; off by default. */
  GMAIL_ALLOW_DIRECT_SEND: boolean
  /** IANA zone for calendar inputs without an offset. */
  DEFAULT_TIMEZONE: string
}

export interface GoogleEnvOptions {
  warn?: (message: string) => void
  /** Injected in tests; defaults to the real file system. */
  readFile?: (path: string) => string
  fileMode?: (path: string) => number
}

const DEFAULT_PORT = 8805
const DEFAULT_MCP_PORT = 8806
const DEFAULT_HTTP_TIMEOUT_MS = 10_000
/** Login URLs live 10 minutes; state is single-use within that window. */
const DEFAULT_STATE_TTL_MS = 10 * 60_000
/** Refresh an access token this long before Google's expiry. */
const DEFAULT_REFRESH_SKEW_MS = 60_000
const MIN_INTERNAL_TOKEN_LENGTH = 32
const MIN_MCP_TOKEN_LENGTH = 32
const TOKEN_KEY_BYTES = 32

function required(source: Record<string, string | undefined>, key: string): string {
  const value = source[key]?.trim() ?? ""
  if (value.length === 0) throw new Error(`${key} is required`)
  return value
}

function readPort(
  source: Record<string, string | undefined>,
  key: string,
  fallback: number,
): number {
  const raw = source[key]?.trim() ?? ""
  if (raw.length === 0) return fallback
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`${key} must be a port number`)
  }
  return port
}

function readNumber(
  source: Record<string, string | undefined>,
  key: string,
  fallback: number,
): number {
  const raw = source[key]?.trim() ?? ""
  if (raw.length === 0) return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} must be a positive number`)
  return value
}

/** Strict `true`/`false` (`1`/`0` also accepted); empty keeps the fallback. */
function readBoolean(
  source: Record<string, string | undefined>,
  key: string,
  fallback: boolean,
): boolean {
  const raw = source[key]?.trim().toLowerCase() ?? ""
  if (raw.length === 0) return fallback
  if (raw === "true" || raw === "1") return true
  if (raw === "false" || raw === "0") return false
  throw new Error(`${key} must be true or false`)
}

/** One MCP bearer: required, 32+ characters, never echoed. */
function readMcpToken(source: Record<string, string | undefined>, key: string): string {
  const value = required(source, key)
  if (value.length < MIN_MCP_TOKEN_LENGTH) {
    throw new Error(`${key} must be at least ${MIN_MCP_TOKEN_LENGTH} characters`)
  }
  return value
}

/**
 * Optional Desktop client of the CLI fallback: both values or neither.
 * Refresh tokens are bound to the OAuth client that minted them, so an
 * imported grant must be refreshed with this client, not the Web one.
 */
function readDesktopClient(
  source: Record<string, string | undefined>,
): { clientId: string | null; clientSecret: string | null } {
  const id = source.GOOGLE_DESKTOP_CLIENT_ID?.trim() ?? ""
  const secret = source.GOOGLE_DESKTOP_CLIENT_SECRET?.trim() ?? ""
  if (id.length === 0 && secret.length === 0) return { clientId: null, clientSecret: null }
  if (id.length === 0 || secret.length === 0) {
    throw new Error(
      "GOOGLE_DESKTOP_CLIENT_ID and GOOGLE_DESKTOP_CLIENT_SECRET are required together",
    )
  }
  return { clientId: id, clientSecret: secret }
}

function readTimeZone(source: Record<string, string | undefined>): string {
  const raw = source.GOOGLE_DEFAULT_TIMEZONE?.trim() ?? ""
  const zone = raw.length === 0 ? DEFAULT_TIME_ZONE : raw
  if (!isValidTimeZone(zone)) {
    throw new Error("GOOGLE_DEFAULT_TIMEZONE must be an IANA time zone")
  }
  return zone
}

/** 32 bytes from base64; the decoded length is checked, the value is not echoed. */
export function readTokenKey(raw: string): Buffer {
  const key = Buffer.from(raw, "base64")
  if (key.length !== TOKEN_KEY_BYTES) {
    throw new Error(`GOOGLE_TOKEN_KEY must decode to ${TOKEN_KEY_BYTES} bytes`)
  }
  return key
}

/**
 * One exact origin per entry, comma-separated. Entries with a path, query,
 * fragment or userinfo are typos that would never match a callback, so they
 * are refused instead of silently ignored. HTTPS is required in production.
 */
export function parseAllowedOrigins(raw: string, production: boolean): string[] {
  const origins: string[] = []
  for (const entry of raw.split(",")) {
    const value = entry.trim()
    if (value.length === 0) continue
    let parsed: URL
    try {
      parsed = new URL(value)
    } catch {
      throw new Error("GOOGLE_ALLOWED_ORIGINS must contain exact http(s) origins")
    }
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password ||
      (parsed.pathname !== "" && parsed.pathname !== "/") ||
      parsed.search ||
      parsed.hash
    ) {
      throw new Error("GOOGLE_ALLOWED_ORIGINS must contain exact http(s) origins")
    }
    if (production && parsed.protocol !== "https:") {
      throw new Error("GOOGLE_ALLOWED_ORIGINS must use https when NODE_ENV=production")
    }
    if (!origins.includes(parsed.origin)) origins.push(parsed.origin)
  }
  if (origins.length === 0) throw new Error("GOOGLE_ALLOWED_ORIGINS is required")
  return origins
}

interface ClientCredentials {
  clientId: string
  clientSecret: string
  /** False only when neither the env pair nor a client file is set at all (#288). */
  configured: boolean
}

/**
 * Reads a 0600 secret file. The mode is enforced in production (injected in
 * tests); a refusal names the variable, never the path's content.
 */
function readSecretFile(
  path: string,
  variable: string,
  production: boolean,
  options: GoogleEnvOptions,
): string {
  const mode = options.fileMode?.(path) ?? statSync(path).mode
  if (production && (mode & 0o077) !== 0) {
    throw new Error(`${variable} must be 0600 (group/other access refused)`)
  }
  const read = options.readFile ?? ((file: string) => readFileSync(file, "utf8"))
  return read(path)
}

/**
 * Env pair or client file, never both. The file is the owner's protected
 * secret location: a JSON object with a `web` (or `installed`) object holding
 * `client_id`/`client_secret`, written 0600. Group/other-readable files are
 * refused in production.
 */
function readClientCredentials(
  source: Record<string, string | undefined>,
  production: boolean,
  options: GoogleEnvOptions,
): ClientCredentials {
  const id = source.GOOGLE_CLIENT_ID?.trim() ?? ""
  const secret = source.GOOGLE_CLIENT_SECRET?.trim() ?? ""
  const file = source.GOOGLE_CLIENT_FILE?.trim() ?? ""
  if (file.length > 0 && (id.length > 0 || secret.length > 0)) {
    throw new Error("set either GOOGLE_CLIENT_ID/GOOGLE_CLIENT_SECRET or GOOGLE_CLIENT_FILE")
  }
  if (file.length > 0) {
    const text = readSecretFile(file, "GOOGLE_CLIENT_FILE", production, options)
    let parsed: unknown
    try {
      parsed = JSON.parse(text) as unknown
    } catch {
      throw new Error("GOOGLE_CLIENT_FILE must be valid JSON")
    }
    const record = typeof parsed === "object" && parsed !== null ? (parsed as Record<string, unknown>) : {}
    const section = (record.web ?? record.installed) as Record<string, unknown> | undefined
    const fileId = typeof section?.client_id === "string" ? section.client_id.trim() : ""
    const fileSecret = typeof section?.client_secret === "string" ? section.client_secret.trim() : ""
    if (fileId.length === 0 || fileSecret.length === 0) {
      throw new Error("GOOGLE_CLIENT_FILE must contain web or installed client_id/client_secret")
    }
    return { clientId: fileId, clientSecret: fileSecret, configured: true }
  }
  if (id.length === 0 && secret.length === 0) {
    // No Web client at all: boot degraded (`not_configured`, #288) so the
    // instance can explain its own setup instead of crash-looping. A HALF
    // pair is still a boot error — that is a typo, not an unconfigured host.
    return { clientId: "", clientSecret: "", configured: false }
  }
  if (id.length === 0 || secret.length === 0) {
    throw new Error("GOOGLE_CLIENT_ID and GOOGLE_CLIENT_SECRET are required together")
  }
  return { clientId: id, clientSecret: secret, configured: true }
}

/**
 * Token-store key: exactly 32 bytes, from `GOOGLE_TOKEN_KEY` (base64) or a
 * 0600 `GOOGLE_TOKEN_KEY_FILE` on the google-data volume, never both.
 */
function readTokenKeyFrom(
  source: Record<string, string | undefined>,
  production: boolean,
  options: GoogleEnvOptions,
): Buffer {
  const raw = source.GOOGLE_TOKEN_KEY?.trim() ?? ""
  const file = source.GOOGLE_TOKEN_KEY_FILE?.trim() ?? ""
  if (raw.length > 0 && file.length > 0) {
    throw new Error("set either GOOGLE_TOKEN_KEY or GOOGLE_TOKEN_KEY_FILE")
  }
  if (file.length > 0) {
    return readTokenKey(readSecretFile(file, "GOOGLE_TOKEN_KEY_FILE", production, options).trim())
  }
  if (raw.length === 0) throw new Error("GOOGLE_TOKEN_KEY or GOOGLE_TOKEN_KEY_FILE is required")
  return readTokenKey(raw)
}

export function loadGoogleEnv(
  source: Record<string, string | undefined> = process.env,
  options: GoogleEnvOptions = {},
): GoogleServiceEnv {
  const production = source.NODE_ENV === "production"
  const tokenKey = readTokenKeyFrom(source, production, options)
  const internalToken = required(source, "GOOGLE_INTERNAL_TOKEN")
  if (internalToken.length < MIN_INTERNAL_TOKEN_LENGTH) {
    throw new Error(`GOOGLE_INTERNAL_TOKEN must be at least ${MIN_INTERNAL_TOKEN_LENGTH} characters`)
  }
  const gmailToken = readMcpToken(source, "GMAIL_MCP_TOKEN")
  const calendarToken = readMcpToken(source, "CALENDAR_MCP_TOKEN")
  if (gmailToken === internalToken) {
    throw new Error("GMAIL_MCP_TOKEN must differ from GOOGLE_INTERNAL_TOKEN")
  }
  if (calendarToken === internalToken) {
    throw new Error("CALENDAR_MCP_TOKEN must differ from GOOGLE_INTERNAL_TOKEN")
  }
  if (gmailToken === calendarToken) {
    throw new Error("GMAIL_MCP_TOKEN and CALENDAR_MCP_TOKEN must differ")
  }
  const credentials = readClientCredentials(source, production, options)
  const desktop = readDesktopClient(source)
  // Origins are only meaningful with a Web client to redirect to; an
  // unconfigured service may leave the list empty (#288). With a client, the
  // list stays required — a callback origin that cannot match is a typo.
  const rawOrigins = source.GOOGLE_ALLOWED_ORIGINS ?? ""
  const allowedOrigins =
    credentials.configured || rawOrigins.trim().length > 0
      ? parseAllowedOrigins(rawOrigins, production)
      : []
  return {
    PORT: readPort(source, "GOOGLE_INTERNAL_PORT", DEFAULT_PORT),
    MCP_PORT: readPort(source, "GOOGLE_MCP_PORT", DEFAULT_MCP_PORT),
    GMAIL_MCP_TOKEN: gmailToken,
    CALENDAR_MCP_TOKEN: calendarToken,
    TOKEN_KEY: tokenKey,
    TOKEN_FILE: resolveTokenFile(source),
    IMPORT_TOKEN_FILE: resolveImportTokenFile(source),
    CLIENT_ID: credentials.clientId,
    CLIENT_SECRET: credentials.clientSecret,
    CONFIGURED: credentials.configured,
    DESKTOP_CLIENT_ID: desktop.clientId,
    DESKTOP_CLIENT_SECRET: desktop.clientSecret,
    ALLOWED_ORIGINS: allowedOrigins,
    INTERNAL_TOKEN: internalToken,
    HTTP_TIMEOUT_MS: readNumber(source, "GOOGLE_HTTP_TIMEOUT_MS", DEFAULT_HTTP_TIMEOUT_MS),
    STATE_TTL_MS: readNumber(source, "GOOGLE_STATE_TTL_MS", DEFAULT_STATE_TTL_MS),
    REFRESH_SKEW_MS: readNumber(source, "GOOGLE_REFRESH_SKEW_MS", DEFAULT_REFRESH_SKEW_MS),
    PRODUCTION: production,
    GMAIL_ALLOW_DIRECT_SEND: readBoolean(source, "GMAIL_ALLOW_DIRECT_SEND", false),
    DEFAULT_TIMEZONE: readTimeZone(source),
  }
}
