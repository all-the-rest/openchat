import { createHash } from "node:crypto"
import type { Context, Hono } from "hono"
import { BackendError } from "@openchat/opencode"
import type { GoogleConnectPort } from "@openchat/opencode"
import type { AppEnv } from "./app"
import type { AppsCache } from "./apps-cache"
import { constantTimeEqual, parseCookies } from "./auth"
import type { EnvConfig } from "./env"
import { jsonError } from "./http"
import { GOOGLE_CALLBACK_PATH, clientAddress, requireAdmin } from "./middleware"
import { FixedWindowThrottle } from "./throttle"

/**
 * Google connect BFF surface (#87). The OpenChat Google service owns the
 * OAuth logic and the encrypted token store (#106); this file is the thin,
 * security-shaped proxy:
 *
 * - `GET /api/auth/google/status` and `POST .../login-url` / `.../disconnect`
 *   forward to the port and let `BackendError` map onto the global status
 *   table (`unsupported` → 501 hides the card).
 * - The public callback `GET /api/auth/google/callback` accepts ONLY
 *   `code` + `state` (+ Google's `error`), forwards that pair single-use to
 *   the Google service, and redirects the browser to a fixed `/apps` outcome.
 *   Tokens never touch this process or the browser; upstream text never
 *   crosses — every outcome is one of a fixed set of redirect codes.
 *
 * Login CSRF binding: login-url sets a path-scoped, HttpOnly cookie holding
 * `sha256(state)` (never the state itself). The callback compares hashes
 * constant-time and clears the cookie on every outcome it handles — a
 * throttled attempt included — so a callback initiated in another browser
 * (or with a forged state) is refused before anything is forwarded. Two
 * pre-handler paths never reach the callback: in session mode an
 * unauthenticated GET bounces to /login with `from` preserved and the
 * cookie deliberately left in place (hash-only, 600 s) so the post-login
 * full-navigation re-hit (exact callback pathname only, see the web
 * `LoginPage` helpers) can still exchange; in basic mode the 401
 * challenge re-presents
 * the same URL. (`SameSite=Lax` sends the cookie on Google's top-level
 * redirect.)
 */
export { GOOGLE_CALLBACK_PATH }
/** Per-address mint/disconnect budget: 10 per 60 s, like the apps actions. */
export const GOOGLE_ACTION_LIMIT = 10
export const GOOGLE_ACTION_WINDOW_MS = 60_000
/** Per-address callback budget: 20 per 60 s, like code tickets. */
export const GOOGLE_CALLBACK_LIMIT = 20
export const GOOGLE_CALLBACK_WINDOW_MS = 60_000

const STATE_COOKIE = "oc_google_state"
const STATE_COOKIE_MAX_AGE_SECONDS = 600
const MAX_CODE_LENGTH = 4096
const MIN_STATE_LENGTH = 8
const MAX_STATE_LENGTH = 256
const BAD_CHARS = /[\s\u0000-\u001f\u007f]/
const GOOGLE_HOST = "accounts.google.com"
const GOOGLE_AUTH_PATH = "/o/oauth2/v2/auth"

export interface GoogleRouteDeps {
  /** Google connect port: the internal service when configured, else the backend. */
  google: GoogleConnectPort
  config: EnvConfig
  cache: AppsCache
  /**
   * True only when `google` IS the Hans backend port (no Google service
   * wired): its `unsupported` status answer then means "not set up yet"
   * and synthesizes `not_configured` (#288). A wired service answering
   * `unsupported` is a broken deployment and keeps the honest 501.
   */
  synthesizeNotConfigured?: boolean
  /** Fixed-line audit sink (`google oauth … result=<code>` only). */
  warn?: (message: string) => void
}

function stateHash(state: string): string {
  return createHash("sha256").update(state).digest("hex")
}

function cookieHeader(config: EnvConfig, value: string, maxAge: number): string {
  const attributes = [
    `${STATE_COOKIE}=${value}`,
    `Path=${GOOGLE_CALLBACK_PATH}`,
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${maxAge}`,
  ]
  if (config.COOKIE_SECURE) attributes.push("Secure")
  return attributes.join("; ")
}

function setStateCookie(c: Context<AppEnv>, config: EnvConfig, state: string): void {
  c.header(
    "Set-Cookie",
    cookieHeader(config, stateHash(state), STATE_COOKIE_MAX_AGE_SECONDS),
  )
}

function clearStateCookie(c: Context<AppEnv>, config: EnvConfig): void {
  c.header("Set-Cookie", cookieHeader(config, "", 0))
}

function isBoundedPairPart(value: string | undefined, max: number): value is string {
  return (
    value !== undefined &&
    value.length >= 1 &&
    value.length <= max &&
    !BAD_CHARS.test(value)
  )
}

function isStateShape(value: string | undefined): value is string {
  return (
    value !== undefined &&
    value.length >= MIN_STATE_LENGTH &&
    value.length <= MAX_STATE_LENGTH &&
    !BAD_CHARS.test(value)
  )
}

/**
 * Last non-empty entry of a forwarded header. Mirrors the `X-Forwarded-For`
 * rule in `middleware.ts`: the trusted proxy appends (or overwrites) its
 * hop last, so the last entry is the one the client could not forge. Only
 * read under `TRUST_PROXY=1` (see `requestOrigin`).
 */
function lastForwardedValue(header: string | undefined): string | undefined {
  if (!header) return undefined
  const entries = header
    .split(",")
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0)
  return entries[entries.length - 1]
}

/**
 * The public origin of this BFF as the browser sees it: scheme and host of
 * the incoming request, with `X-Forwarded-Proto`/`X-Forwarded-Host`
 * honored only when `TRUST_PROXY=1` (single trusted proxy, doc 11 — the
 * same topology that makes the forwarded address trustworthy). Returns
 * `null` when no clean http(s) origin can be derived; the caller then
 * rejects the login URL rather than guessing.
 */
function requestOrigin(c: Context<AppEnv>, config: EnvConfig): string | null {
  let protocol = ""
  let host = ""
  try {
    const url = new URL(c.req.url)
    protocol = url.protocol.replace(/:$/, "").toLowerCase()
    host = url.host.toLowerCase()
  } catch {
    // Fall through to the Host header below.
  }
  host = c.req.header("host")?.trim().toLowerCase() || host
  if (config.TRUST_PROXY) {
    const forwardedHost = lastForwardedValue(c.req.header("x-forwarded-host"))?.toLowerCase()
    if (forwardedHost) host = forwardedHost
    const forwardedProto = lastForwardedValue(c.req.header("x-forwarded-proto"))?.toLowerCase()
    if (forwardedProto === "http" || forwardedProto === "https") protocol = forwardedProto
  }
  if (!host || BAD_CHARS.test(host) || /[@/\\]/.test(host)) return null
  if (protocol !== "http" && protocol !== "https") return null
  try {
    return new URL(`${protocol}://${host}`).origin
  } catch {
    return null
  }
}

/**
 * The `redirect_uri` Hans built into the Google URL must be present
 * exactly once and must point back at this BFF: its origin equals the
 * derived request origin and its pathname is the callback path, with no
 * userinfo, query or fragment (parser tricks such as `localhost@evil`
 * or a trailing-dot host fail the origin or userinfo check). `client_id`
 * is deliberately not checked here: Hans owns it (host env, hans#85) and
 * Google's client registry binds it — the BFF has no configured value to
 * compare against.
 */
function validRedirectUri(authUrl: URL, expectedOrigin: string | null): boolean {
  if (expectedOrigin === null) return false
  const values = authUrl.searchParams.getAll("redirect_uri")
  if (values.length !== 1) return false
  const raw = values[0] as string
  if (raw.length === 0 || BAD_CHARS.test(raw) || raw.includes("\\")) return false
  let redirect: URL
  try {
    redirect = new URL(raw)
  } catch {
    return false
  }
  return (
    !redirect.username &&
    !redirect.password &&
    redirect.search === "" &&
    redirect.hash === "" &&
    redirect.origin === expectedOrigin &&
    redirect.pathname === GOOGLE_CALLBACK_PATH
  )
}

/**
 * The browser may only be sent to Google's authorization endpoint (or,
 * fake mode only, to our own callback — a relative URL from Hans under
 * `BACKEND_MODE=hans` is a host bug and is rejected like any foreign
 * URL). The absolute branch additionally requires a `redirect_uri` that
 * points back at this BFF (see `validRedirectUri`). Anything else Hans
 * returns — including a state-less URL, which cannot be cookie-bound —
 * is a fixed 502, so a host bug cannot turn the BFF into an open
 * redirect.
 */
function allowedLoginState(
  rawUrl: string,
  allowRelative: boolean,
  expectedOrigin: string | null,
): string | null {
  if (
    rawUrl.length === 0 ||
    rawUrl.length > 4096 ||
    BAD_CHARS.test(rawUrl) ||
    rawUrl.includes("\\") ||
    rawUrl.startsWith("//")
  ) {
    return null
  }
  let url: URL
  try {
    url = rawUrl.startsWith("/")
      ? new URL(rawUrl, "http://localhost")
      : new URL(rawUrl)
  } catch {
    return null
  }
  if (rawUrl.startsWith("/")) {
    if (!allowRelative || url.pathname !== GOOGLE_CALLBACK_PATH) return null
  } else if (
    url.protocol !== "https:" ||
    url.host !== GOOGLE_HOST ||
    url.pathname !== GOOGLE_AUTH_PATH ||
    !validRedirectUri(url, expectedOrigin)
  ) {
    return null
  }
  const state = url.searchParams.get("state")
  if (state === null) return null
  return isStateShape(state) ? state : null
}

function fixedRedirect(c: Context<AppEnv>, query: string): Response {
  c.header("Cache-Control", "no-store")
  c.header("Referrer-Policy", "no-referrer")
  return c.redirect(`/apps?${query}`, 302)
}

function callbackOutcomeCode(error: unknown): string {
  if (error instanceof BackendError) {
    if (error.code === "invalid") return "invalid"
    if (error.code === "unsupported") return "unsupported"
  }
  return "unavailable"
}

/** Registers the Google connect routes; the auth middleware has run. */
export function registerGoogleRoutes(app: Hono<AppEnv>, deps: GoogleRouteDeps): void {
  const { google, config } = deps
  const actionThrottle = new FixedWindowThrottle({
    limit: GOOGLE_ACTION_LIMIT,
    windowMs: GOOGLE_ACTION_WINDOW_MS,
  })
  const callbackThrottle = new FixedWindowThrottle({
    limit: GOOGLE_CALLBACK_LIMIT,
    windowMs: GOOGLE_CALLBACK_WINDOW_MS,
  })
  const audit = (result: string) => {
    // Fixed outcome words only: never codes, states, accounts or content.
    deps.warn?.(`google oauth result=${result}`)
  }

  const throttleGuard = (
    c: Context<AppEnv>,
    throttle: FixedWindowThrottle,
    message: string,
  ): Response | undefined => {
    const address = clientAddress(c, config.TRUST_PROXY)
    const status = throttle.check(address)
    if (status.limited) {
      c.header("Retry-After", String(status.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", message)
    }
    throttle.record(address)
    return undefined
  }

  // One deployment-wide Google grant (#187): only an administrator may read
  // its status, replace it or disconnect it. Per-account grants are a later
  // change; until then the narrower surface is the honest one.
  app.get("/api/auth/google/status", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    c.header("Cache-Control", "no-store")
    try {
      return c.json(await google.googleStatus())
    } catch (error) {
      // Hans has no Google surface of its own (#106 moved it to the Google
      // service): when the port IS the Hans backend (no service wired), an
      // `unsupported` answer means "not set up on this instance yet", not
      // "feature absent" — the admin setup guide (#288) needs that state.
      // A wired service or another backend keeps the honest 501.
      if (
        deps.synthesizeNotConfigured === true &&
        error instanceof BackendError &&
        error.code === "unsupported"
      ) {
        return c.json({ state: "not_configured", account: null, scopes: [] })
      }
      throw error
    }
  })

  app.post("/api/auth/google/login-url", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, actionThrottle, "Too many Google connect attempts")
    if (limited) return limited
    const origin = requestOrigin(c, config)
    // The service builds `state` + PKCE server-side; the BFF only supplies the
    // callback it derived from this request, so Google returns to this origin.
    const { url } = await google.googleLoginUrl(
      origin === null ? undefined : { redirectUri: `${origin}${GOOGLE_CALLBACK_PATH}` },
    )
    const state = allowedLoginState(
      url,
      config.BACKEND_MODE === "fake",
      origin,
    )
    if (state === null) {
      return jsonError(c, 502, "google_unavailable", "The Google connect is unavailable")
    }
    setStateCookie(c, config, state)
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")
    audit("started")
    return c.json({ url })
  })

  app.post("/api/auth/google/disconnect", async (c) => {
    const denied = requireAdmin(c)
    if (denied) return denied
    const limited = throttleGuard(c, actionThrottle, "Too many Google connect attempts")
    if (limited) return limited
    await google.disconnectGoogle()
    deps.cache.invalidate()
    audit("disconnected")
    return c.json({ ok: true })
  })

  app.get(GOOGLE_CALLBACK_PATH, async (c) => {
    // The binding cookie is single-use: every outcome handled here clears
    // it (the pre-handler login bounce in `middleware.ts` deliberately
    // does not — see the header comment), so clear before the throttle
    // guard — a throttled attempt must not leave a live binding behind.
    clearStateCookie(c, config)
    const limited = throttleGuard(c, callbackThrottle, "Too many Google connect attempts")
    if (limited) {
      audit("throttled")
      return limited
    }

    if (c.req.query("error") !== undefined) {
      audit("denied")
      return fixedRedirect(c, "google=error&code=denied")
    }
    const code = c.req.query("code")
    const state = c.req.query("state")
    if (!isBoundedPairPart(code, MAX_CODE_LENGTH) || !isStateShape(state)) {
      audit("invalid")
      return fixedRedirect(c, "google=error&code=invalid")
    }
    const presented = parseCookies(c.req.header("cookie") ?? null)[STATE_COOKIE]
    const expected = stateHash(state)
    if (
      presented === undefined ||
      presented.length !== expected.length ||
      !constantTimeEqual(presented, expected)
    ) {
      audit("state_mismatch")
      return fixedRedirect(c, "google=error&code=state_mismatch")
    }

    try {
      // Exactly {code, state} crosses — never a token, never anything else.
      await google.exchangeGoogleCallback({ code, state })
    } catch (error) {
      const outcome = callbackOutcomeCode(error)
      audit(outcome)
      return fixedRedirect(c, `google=error&code=${outcome}`)
    }
    deps.cache.invalidate()
    audit("connected")
    return fixedRedirect(c, "google=connected")
  })
}
