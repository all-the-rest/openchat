/**
 * Browser-auth configuration: the mode, the trusted-header contract and the
 * local-login credentials. Kept in its own module so `env.ts` stays under the
 * 400-line ceiling and the header-mode trust boundary is audited in one place.
 * Values are parsed in every mode (rollback keeps them in `.env`) but required
 * only in the mode that uses them.
 */
import { isValidExternalId } from "./external-id"
import { loadCredentialEnv } from "./env-auth"
import {
  MAX_GROUP_NAME_LENGTH,
  parseEndSessionUrl,
  parseIdentityHeader,
  parseTrustedProxy,
  requireGateIdentityHeader,
  requireHostPrefix,
  signupGroupNames,
} from "./header-auth"
import { read, readSecret } from "./env-parse"

/** `header` trusts the forward-auth gate's identity header; the others keep local login. */
export type AuthMode = "session" | "basic" | "header"

export interface AuthHeaderEnv {
  /** Lowercase header name copied by the gate; default `x-authentik-uid`. */
  AUTH_IDENTITY_HEADER: string
  /** Direct peer of the BFF (Caddy) as an IP or CIDR; required in header mode. */
  AUTH_HEADER_TRUSTED_PROXY: string
  /** Absolute https URL the SPA navigates to on sign-out; required in header mode. */
  AUTHENTIK_END_SESSION_URL: string
  /**
   * Stable gate identity bound to the first super-admin in header mode. Empty
   * in session/basic modes and when an existing store already has an admin.
   */
  OPENCHAT_ADMIN_EXTERNAL_ID: string
  /**
   * Comma-separated Authentik groups that may create an account on first sign
   * in (#204). Empty disables JIT signup; the list is normalized, never a
   * role source.
   */
  AUTH_SIGNUP_GROUP: string
}

/**
 * Validates `AUTH_SIGNUP_GROUP`. It is a comma-separated list of exact group
 * names: trimming each entry and refusing an empty one keeps a typo like
 * `a,,b` or a trailing comma from silently matching nothing (or everything).
 * Control bytes would smuggle a second header line into the match, so they
 * are refused too. Empty means signup stays disabled.
 */
export function parseSignupGroups(raw: string | undefined): string {
  const value = (raw ?? "").trim()
  if (value === "") return ""
  if (/[\u0000-\u001f\u007f]/.test(value)) {
    throw new Error("AUTH_SIGNUP_GROUP must not contain control characters")
  }
  const groups = signupGroupNames(value)
  if (groups.length !== value.split(",").length) {
    throw new Error("AUTH_SIGNUP_GROUP has an empty group name (check commas)")
  }
  for (const group of groups) {
    if (group.length > MAX_GROUP_NAME_LENGTH) {
      throw new Error(
        `AUTH_SIGNUP_GROUP names a group longer than ${MAX_GROUP_NAME_LENGTH} characters`,
      )
    }
  }
  return [...new Set(groups)].join(",")
}

/** A typo must never silently become the local login on a production host. */
export function parseAuthMode(
  source: Record<string, string | undefined>,
  production: boolean,
  warn: (message: string) => void,
): AuthMode {
  const value = read(source, "AUTH_MODE")
  if (value === undefined) return "session"
  if (value === "basic" || value === "session" || value === "header") return value
  if (production) throw new Error("AUTH_MODE must be session, basic or header")
  warn("AUTH_MODE is unknown; using session")
  return "session"
}

export function loadAuthHeaderEnv(
  source: Record<string, string | undefined>,
  authMode: AuthMode,
  warn: (message: string) => void,
): AuthHeaderEnv {
  const identityHeader = parseIdentityHeader(source.AUTH_IDENTITY_HEADER)
  const proxyRaw = read(source, "AUTH_HEADER_TRUSTED_PROXY") ?? ""
  const endSessionRaw = read(source, "AUTHENTIK_END_SESSION_URL") ?? ""
  // Parsed in every mode (a kept rollback value must still be valid), used
  // only in header mode.
  const signupGroup = parseSignupGroups(source.AUTH_SIGNUP_GROUP)
  let trustedProxy = ""
  let endSessionUrl = ""
  if (authMode === "header") {
    // A name the gate does not strip would be client-supplied: fail closed.
    requireGateIdentityHeader(identityHeader)
    if (!proxyRaw) throw new Error("AUTH_HEADER_TRUSTED_PROXY must be set when AUTH_MODE=header")
    if (!endSessionRaw) {
      throw new Error("AUTHENTIK_END_SESSION_URL must be set when AUTH_MODE=header")
    }
    trustedProxy = parseTrustedProxy(proxyRaw)
    requireHostPrefix(trustedProxy)
    endSessionUrl = parseEndSessionUrl(endSessionRaw)
    warn(
      "AUTH_MODE=header trusts the identity header from AUTH_HEADER_TRUSTED_PROXY only; " +
        "the BFF must not be reachable except through the gate",
    )
    if (signupGroup) {
      warn(
        `AUTH_SIGNUP_GROUP=${signupGroup}: an unknown identity in one of these groups creates a user account`,
      )
    }
  } else {
    if (proxyRaw) trustedProxy = parseTrustedProxy(proxyRaw)
    if (endSessionRaw) endSessionUrl = parseEndSessionUrl(endSessionRaw)
  }
  const adminExternalId = (read(source, "OPENCHAT_ADMIN_EXTERNAL_ID") ?? "").trim()
  if (adminExternalId && !isValidExternalId(adminExternalId)) {
    throw new Error("OPENCHAT_ADMIN_EXTERNAL_ID must be one bounded token")
  }
  return {
    AUTH_IDENTITY_HEADER: identityHeader,
    AUTH_HEADER_TRUSTED_PROXY: trustedProxy,
    AUTHENTIK_END_SESSION_URL: endSessionUrl,
    OPENCHAT_ADMIN_EXTERNAL_ID: adminExternalId,
    AUTH_SIGNUP_GROUP: signupGroup,
  }
}

/**
 * Header mode has no login form and no password oracle: a credential is not
 * required there. Existing values are still read so a rollback is an env flip.
 * HTTP Basic cannot verify a bcrypt hash, so basic mode refuses one.
 */
export function loadLoginCredentials(
  source: Record<string, string | undefined>,
  authMode: AuthMode,
): { password: string; passwordHash: string } {
  if (authMode === "header") {
    return {
      password: readSecret(source, "OPENCHAT_PASSWORD") ?? "",
      passwordHash: readSecret(source, "OPENCHAT_PASSWORD_HASH") ?? "",
    }
  }
  const credentials = loadCredentialEnv({
    password: readSecret(source, "OPENCHAT_PASSWORD"),
    passwordHash: readSecret(source, "OPENCHAT_PASSWORD_HASH"),
  })
  if (authMode === "basic" && credentials.passwordHash) {
    throw new Error(
      "AUTH_MODE=basic requires OPENCHAT_PASSWORD; HTTP Basic cannot verify a bcrypt hash",
    )
  }
  return credentials
}

/**
 * Session/basic modes need a signing secret and (for session) a Secure cookie.
 * Header mode issues no cookie, so neither is required; both stay read for
 * rollback.
 */
export const MIN_SECRET_LENGTH = 32

export function assertProductionCookiePolicy(
  authMode: AuthMode,
  production: boolean,
  secret: string | undefined,
  cookieSecure: boolean,
  allowInsecureCookie: boolean,
  warn: (message: string) => void,
): void {
  if (!production || authMode === "header") return
  if (!secret) throw new Error("SESSION_SECRET must be set when NODE_ENV=production")
  if (secret.length < MIN_SECRET_LENGTH) {
    throw new Error(
      `SESSION_SECRET must be at least ${MIN_SECRET_LENGTH} characters when NODE_ENV=production`,
    )
  }
  if (authMode === "session" && !cookieSecure) {
    if (!allowInsecureCookie) {
      throw new Error(
        "COOKIE_SECURE=1 is required when NODE_ENV=production with AUTH_MODE=session " +
          "(or set AUTH_MODE=basic or ALLOW_INSECURE_COOKIE=1)",
      )
    }
    warn("ALLOW_INSECURE_COOKIE=1: the session cookie is sent without Secure")
  }
}
