import { createHash, createHmac, timingSafeEqual } from "node:crypto"
import type { AccountStore, AccountUser } from "./account-store"
import { readTrustedIdentity } from "./header-auth"

/**
 * The app session cookie. With `Secure` the name carries the `__Host-` prefix:
 * a browser then refuses any cookie with that name that also carries a `Domain`
 * attribute, so a sibling subdomain cannot shadow or toss it. Development keeps
 * the plain name so a cookie set over plain HTTP still works. Only the name that
 * matches the current configuration is read, never both.
 */
export const SESSION_COOKIE = "oc_session"
export const SECURE_SESSION_COOKIE = "__Host-oc_session"

/**
 * Stable code for every header-mode denial. One code for a missing header, an
 * untrusted peer and an unmapped identity means a client cannot tell which
 * check failed; there is no password to probe in this mode.
 */
export const HEADER_AUTH_FAILURE_CODE = "no_account_for_identity"

export interface AuthSettings {
  mode: "session" | "basic" | "header"
  user: string
  /** Plaintext credential; empty when `passwordHash` is configured. */
  password: string
  /** bcrypt hash (`$2a$`, `$2b$` or `$2y$`); empty for a plaintext deployment. */
  passwordHash: string
  secret: string
  ttlSeconds: number
  secureCookie: boolean
  /** Lowercase name of the gate's identity header (header mode only). */
  identityHeader: string
  /** Direct socket peer the identity header may come from (header mode only). */
  trustedProxy: string
}

/** Hashes both inputs to a fixed length before the constant-time compare. */
export function constantTimeEqual(left: string, right: string): boolean {
  const digestLeft = createHash("sha256").update(left).digest()
  const digestRight = createHash("sha256").update(right).digest()
  return timingSafeEqual(digestLeft, digestRight)
}

/**
 * Domain separator for the derived per-user cookie key. Changing it invalidates
 * every issued cookie, so it is versioned rather than renamed on a whim. v1 was
 * keyed by the single credential; v2 is keyed by the account id, so a cookie can
 * never be replayed across accounts.
 */
const SIGNING_KEY_LABEL = "openchat-session-key-v2"

/**
 * Derives one account's cookie-signing key from `SESSION_SECRET` and its id.
 * `SESSION_SECRET` is the HMAC key and the id the message, so the result never
 * equals the secret and one account's key says nothing about another's. The id
 * binds the key: a payload edited to another account's id fails the signature.
 */
export function deriveUserSigningKey(secret: string, userId: string): string {
  return createHmac("sha256", secret)
    .update(`${SIGNING_KEY_LABEL}\u0000${userId}`)
    .digest("base64url")
}

function sign(payload: string, key: string): string {
  return createHmac("sha256", key).update(payload).digest("base64url")
}

/**
 * Mints the session payload `userId.sessionEpoch.expires` signed with that
 * account's key. The epoch is embedded, so bumping it in the store revokes every
 * cookie minted before, without a server-side session list.
 */
export function createSessionValue(
  settings: Pick<AuthSettings, "secret" | "ttlSeconds">,
  account: Pick<AccountUser, "id" | "sessionEpoch">,
  now = Date.now(),
): string {
  const expires = Math.floor(now / 1000) + settings.ttlSeconds
  const payload = `${account.id}.${account.sessionEpoch}.${expires}`
  return `${payload}.${sign(payload, deriveUserSigningKey(settings.secret, account.id))}`
}

/**
 * Returns the account for a valid, unexpired cookie; otherwise `null`.
 *
 * Fails closed on every shape it does not know: the pre-account cookie was
 * `user.expires.signature` (two payload parts), so it can never be reinterpreted
 * as an account cookie. A disabled account or a stale `sessionEpoch` (password
 * change, admin disable) also answers `null`.
 */
export function readSessionValue(
  value: string,
  settings: Pick<AuthSettings, "secret">,
  accounts: AccountStore,
  now = Date.now(),
): SessionAccount | null {
  const separator = value.lastIndexOf(".")
  if (separator <= 0) return null
  const payload = value.slice(0, separator)
  const signature = value.slice(separator + 1)
  const parts = payload.split(".")
  if (parts.length !== 3) return null
  const [userId, epochText, expiresText] = parts as [string, string, string]
  const epoch = Number(epochText)
  const expires = Number(expiresText)
  if (!userId || !Number.isSafeInteger(epoch) || !Number.isInteger(expires)) return null
  if (expires * 1000 <= now) return null
  const expected = sign(payload, deriveUserSigningKey(settings.secret, userId))
  if (!constantTimeEqual(signature, expected)) return null
  const account = accounts.findById(userId)
  if (!account || account.disabledAt) return null
  if (account.sessionEpoch !== epoch) return null
  return publicAccount(account)
}

/** The only cookie name the current configuration accepts. */
export function sessionCookieName(
  settings: Pick<AuthSettings, "secureCookie">,
): string {
  return settings.secureCookie ? SECURE_SESSION_COOKIE : SESSION_COOKIE
}

function cookieAttributes(settings: AuthSettings, maxAge: number): string {
  const attributes = [`Path=/`, "HttpOnly", "SameSite=Lax", `Max-Age=${maxAge}`]
  if (settings.secureCookie) attributes.push("Secure")
  return attributes.join("; ")
}

export function sessionCookie(
  settings: AuthSettings,
  account: Pick<AccountUser, "id" | "sessionEpoch">,
  now = Date.now(),
): string {
  const name = sessionCookieName(settings)
  return `${name}=${createSessionValue(settings, account, now)}; ${cookieAttributes(settings, settings.ttlSeconds)}`
}

/**
 * Clears the cookie in this browser. There is no per-session server record, so a
 * copied value keeps working until its TTL - but a password change or disable
 * bumps the account's `sessionEpoch`, which invalidates every cookie minted
 * before it for that account only.
 */
export function clearSessionCookie(settings: AuthSettings): string {
  return `${sessionCookieName(settings)}=; ${cookieAttributes(settings, 0)}`
}

export function parseCookies(header: string | null): Record<string, string> {
  const cookies: Record<string, string> = {}
  if (!header) return cookies
  for (const entry of header.split(";")) {
    const separator = entry.indexOf("=")
    if (separator <= 0) continue
    const name = entry.slice(0, separator).trim()
    const value = entry.slice(separator + 1).trim()
    if (name) cookies[name] = value
  }
  return cookies
}

/** Validates `Authorization: Basic base64(user:password)`. */
export function verifyBasic(
  header: string | null,
  settings: AuthSettings,
): string | null {
  if (!header) return null
  const match = /^Basic\s+(.+)$/i.exec(header.trim())
  const encoded = match?.[1]
  if (!encoded) return null
  let decoded: string
  try {
    decoded = atob(encoded)
  } catch {
    return null
  }
  // Basic auth only knows the plaintext pair; config refuses hash + basic.
  if (!settings.password) return null
  return constantTimeEqual(decoded, `${settings.user}:${settings.password}`)
    ? settings.user
    : null
}

/**
 * The login verifier seam: tests inject one they can hold open or count. The
 * default in `auth-routes.ts` is the account store's bcrypt check.
 */
export type CredentialVerifier = (
  email: string,
  password: string,
) => Promise<AccountUser | null>

/** What one authenticated request carries into the route handlers. */
export interface AuthenticatedRequest {
  /** The principal: the account id in session mode, the env user in basic mode. */
  user: string
  /** The loaded account; absent in basic mode, which stays environment-based. */
  account?: SessionAccount
}

/**
 * An account as the request context may see it: never the bcrypt digest.
 * Routes only need identity and role, so the credential stays in the store.
 */
export type SessionAccount = Omit<AccountUser, "passwordHash">

function publicAccount(account: AccountUser): SessionAccount {
  const { passwordHash: _passwordHash, ...rest } = account
  return rest
}

/**
 * Maps one trusted identity to its OpenChat account. OpenChat is the
 * authoritative user store: an identity that has no account (or whose account
 * was disabled) is refused. There is no JIT creation here — onboarding stays
 * invite-only.
 */
export function findIdentityAccount(
  identity: string,
  accounts: AccountStore | undefined,
): SessionAccount | null {
  if (!accounts || !identity) return null
  const account = accounts.findByExternalId(identity)
  if (!account || account.disabledAt) return null
  return publicAccount(account)
}

/**
 * Resolves the authenticated principal for a request. Session mode reads the
 * signed cookie only; basic mode reads the Authorization header against the
 * environment credential; header mode reads ONLY the configured identity
 * header from the DIRECT socket peer and maps it to an account. Modes never
 * fall into each other: no cookie or Basic credential is consulted in header
 * mode, and no identity header is consulted in the other two.
 */
export function authenticate(
  request: Request,
  settings: AuthSettings,
  accounts: AccountStore | undefined,
  now = Date.now(),
  remoteAddress?: string,
): AuthenticatedRequest | null {
  if (settings.mode === "header") {
    const identity = readTrustedIdentity(request, settings, remoteAddress)
    if (!identity) return null
    const account = findIdentityAccount(identity, accounts)
    return account === null ? null : { user: account.id, account }
  }
  if (settings.mode === "basic") {
    const user = verifyBasic(request.headers.get("authorization"), settings)
    return user === null ? null : { user }
  }
  // Session mode is configured with an account store; without one nothing
  // can be loaded, so the request fails closed.
  if (!accounts) return null
  const cookies = parseCookies(request.headers.get("cookie"))
  // Only the active name authenticates: when Secure is on, a `oc_session`
  // cookie planted by an older release or a sibling subdomain is ignored.
  const value = cookies[sessionCookieName(settings)]
  if (!value) return null
  const account = readSessionValue(value, settings, accounts, now)
  return account === null ? null : { user: account.id, account }
}
