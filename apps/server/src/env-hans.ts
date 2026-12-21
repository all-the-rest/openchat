/**
 * Hans backend configuration. Kept in its own module so `env.ts` stays under
 * the file-length ceiling.
 */
import { read, readSecret } from "./env-parse"

export const DEFAULT_HANS_URL = "http://127.0.0.1:8787"

/** Default sync identity for the runtime account mirror (#205). */
export const DEFAULT_HANS_SYNC_USER = "openchat-sync"

export interface HansEnv {
  HANS_URL: string
  /** Hans service-user name; must match a configured Hans user. */
  HANS_USERNAME: string
  /** Basic-auth password for that Hans service user; unused in SSO mode. */
  HANS_PASSWORD: string
  /**
   * Legacy model fallback/default preference; deprecated in favour of Hans'
   * `/api/models` catalogue. Synthesized only when that catalogue is empty; it
   * never locks prompt validation when catalogue entries exist.
   */
  HANS_MODEL: string
  /**
   * Forwarded-user header for SSO (issue #99), e.g. `X-OpenChat-User`.
   * Empty = off: the BFF uses the service credential. When set, the BFF
    * forwards each account id and does not need a service-user password.
    * Must equal the header name seeded into Hans (`sso.headers`).
   */
  HANS_SSO_HEADER: string
  /**
   * Dedicated Hans admin the BFF runs the runtime account mirror as (#205).
   * Seeded into `hans.json` when SSO is configured; never a managed `u_...`
   * principal and never removed. Defaults to `openchat-sync`.
   */
  HANS_SYNC_USER: string
}

function readHansUrl(source: Record<string, string | undefined>): string {
  const raw = read(source, "HANS_URL")
  if (!raw) return DEFAULT_HANS_URL
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("HANS_URL must be an absolute http(s) URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("HANS_URL must use http or https")
  }
  if (url.username || url.password) {
    throw new Error(
      "HANS_URL must not embed credentials; use HANS_USERNAME and HANS_PASSWORD",
    )
  }
  const path = url.pathname.replace(/\/+$/, "")
  return path.length > 0 ? `${url.origin}${path}` : url.origin
}

export function loadHansEnv(
  source: Record<string, string | undefined>,
  options: {
    backendMode: string
    authMode: "session" | "basic" | "header"
    warn: (message: string) => void
    production?: boolean
  },
): HansEnv {
  const password = readSecret(source, "HANS_PASSWORD") ?? ""
  const ssoHeader = readSsoHeader(source)
  // Header account mode also carries a per-request mapped account, so it is a
  // valid source for the BFF→Hans identity. Basic mode has no account to assert
  // and stays the one forbidden pairing.
  if (options.backendMode === "hans" && ssoHeader && options.authMode === "basic") {
    throw new Error("HANS_SSO_HEADER requires AUTH_MODE=session or header")
  }
  if (options.backendMode === "hans" && !password && !ssoHeader) {
    // Password mode refuses to boot without its service credential; trusted
    // SSO mode has no Basic-auth fallback and intentionally needs no password.
    if (options.production) {
      throw new Error(
        "HANS_PASSWORD must be set when BACKEND_MODE=hans and HANS_SSO_HEADER is empty in production",
      )
    }
    options.warn("BACKEND_MODE=hans without HANS_PASSWORD; Hans will answer 401")
  }
  return {
    HANS_URL: readHansUrl(source),
    HANS_USERNAME: read(source, "HANS_USERNAME") ?? "hans",
    HANS_PASSWORD: password,
    HANS_MODEL: read(source, "HANS_MODEL") ?? "",
    HANS_SSO_HEADER: ssoHeader,
    HANS_SYNC_USER: read(source, "HANS_SYNC_USER") ?? DEFAULT_HANS_SYNC_USER,
  }
}

/**
 * The forwarded-user header name must be a single RFC 7230 token: Hans
 * rejects anything else, and a value with whitespace or a comma could smuggle
 * a second header. Empty means SSO forwarding is off.
 */
function readSsoHeader(source: Record<string, string | undefined>): string {
  const raw = read(source, "HANS_SSO_HEADER")?.trim() ?? ""
  if (raw === "") return ""
  if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(raw)) {
    throw new Error("HANS_SSO_HEADER must be a single HTTP header token")
  }
  return raw
}
