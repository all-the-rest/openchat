import type { Context } from "hono"
import type { Hono } from "hono"
import { CHAT_FILE_BODY_CEILING_BYTES } from "@openchat/contracts"
import { runWithHansUser } from "@openchat/opencode"
import { isPublicSharePath } from "./share-routes"
import type { AccountStore } from "./account-store"
import { authenticate, HEADER_AUTH_FAILURE_CODE } from "./auth"
import type { AuthSettings, SessionAccount } from "./auth"
import type { AppEnv } from "./app"
import type { EnvConfig } from "./env"
import { isChatFilesUploadPath } from "./chat-files-paths"
import { jsonError, payloadTooLarge } from "./http"
import { ARTIFACT_BODY_MAX_BYTES, ARTIFACT_DOCUMENTS_PATH, MAX_BODY_BYTES } from "./limits"
import { PET_SHEET_BYTES_CEILING } from "./env-pets"
import type { HeaderSignup } from "./header-signup"
import { isPetsUploadPath } from "./pets-paths"
import type { FixedWindowThrottle } from "./throttle"
import { TRANSCRIBE_PATH } from "./transcribe"

const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"])
export const LOGIN_PATH = "/api/auth/login"
/**
 * Invite acceptance is the second public credential route: a visitor has no
 * session yet, so the guard must let it reach its own throttle and token check.
 */
export const INVITE_ACCEPT_PATH = "/api/auth/invite/accept"
/**
 * Google OAuth callback (#87). Owned here so the node adapter's gate and
 * the Google routes share one spelling without an import cycle
 * (`google.ts` imports `clientAddress` from this module).
 */
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback"
const LOGOUT_PATH = "/api/auth/logout"
const ARTIFACTS_PATH = "/api/artifacts"

function requestHost(c: Context): string | undefined {
  const header = c.req.header("host")?.trim()
  if (header) return header.toLowerCase()
  try {
    return new URL(c.req.url).host.toLowerCase()
  } catch {
    return undefined
  }
}

/**
 * Rejects state-changing requests that a browser marks as cross-origin.
 * `Origin` is compared on host and port only, so a TLS-terminating dev proxy
 * may change the scheme. Requests without both headers (curl, tests, native
 * clients) are allowed and rely on the session cookie or basic auth.
 */
function isCrossOrigin(c: Context): boolean {
  const origin = c.req.header("origin")
  if (origin !== undefined) {
    let originHost: string | undefined
    try {
      originHost = new URL(origin).host.toLowerCase()
    } catch {
      originHost = undefined
    }
    const host = requestHost(c)
    if (!originHost || !host || originHost !== host) return true
  }

  const site = c.req.header("sec-fetch-site")?.trim().toLowerCase()
  if (site !== undefined && site !== "same-origin" && site !== "none") return true

  return false
}

function isJsonEndpoint(c: Context): boolean {
  if (SAFE_METHODS.has(c.req.method)) return false
  if (!c.req.path.startsWith("/api/")) return false
  // Logout has no body; transcribe carries raw audio and enforces the
  // dictation cap itself; the chat-file upload carries bytes, not JSON.
  return (
    c.req.path !== LOGOUT_PATH &&
    c.req.path !== TRANSCRIBE_PATH &&
    !isChatFilesUploadPath(c.req.path) &&
    !isPetsUploadPath(c.req.path)
  )
}

function hasJsonContentType(c: Context): boolean {
  const type = c.req.header("content-type") ?? ""
  return type.split(";")[0]?.trim().toLowerCase() === "application/json"
}

function declaredContentLength(c: Context): number | undefined {
  const header = c.req.header("content-length")
  if (!header) return undefined
  const value = Number(header)
  return Number.isFinite(value) ? value : undefined
}

/** Caps a header-derived key so a huge header cannot grow the throttle map. */
const MAX_ADDRESS_LENGTH = 128

function trimmedHeader(value: string | undefined): string | undefined {
  const trimmed = value?.trim()
  return trimmed ? trimmed : undefined
}

/**
 * Last non-empty `X-Forwarded-For` entry. nginx (`$proxy_add_x_forwarded_for`)
 * and Traefik *append* the hop they observed, so the rightmost entry is the one
 * the trusted proxy added; everything to its left was supplied by the client.
 */
function lastForwardedEntry(header: string | undefined): string | undefined {
  if (!header) return undefined
  const entries = header.split(",")
  for (let index = entries.length - 1; index >= 0; index -= 1) {
    const entry = entries[index]?.trim()
    if (entry) return entry
  }
  return undefined
}

/**
 * Declared-body cap per path. An artifact document may be 1 MiB, far above the
 * generic JSON cap, so that one route gets its own ceiling; the route enforces
 * the document limit itself. Dictation uploads are capped by
 * `DICTATION_MAX_BYTES` inside the route, which streams and aborts at the cap.
 */
function bodyCap(pathname: string): number {
  if (pathname === TRANSCRIBE_PATH) return Number.POSITIVE_INFINITY
  if (pathname === ARTIFACTS_PATH || pathname === ARTIFACT_DOCUMENTS_PATH) {
    return ARTIFACT_BODY_MAX_BYTES
  }
  // The route rejects above WORKSPACE_MAX_FILE_BYTES, which the env clamps to
  // this ceiling; the guard only keeps a huge declared length off the socket.
  if (isChatFilesUploadPath(pathname)) return CHAT_FILE_BODY_CEILING_BYTES
  // Raw pet uploads bypass the JSON cap; the route enforces the configured
  // (lower) sheet cap, this is only the largest cap an env value can allow.
  if (isPetsUploadPath(pathname)) return PET_SHEET_BYTES_CEILING
  return MAX_BODY_BYTES
}

/**
 * Per-client bucket key. The socket address comes from the node adapter; the
 * forwarding headers are client-controlled, so they are only read when the
 * operator explicitly sets `TRUST_PROXY=1`. The deployment must run exactly one
 * reverse proxy and that proxy must append to `X-Forwarded-For`; the last entry
 * is then the only hop the client could not forge. `X-Real-IP` is the fallback
 * for a proxy that sets only that header. See
 * `docs/implementation/11-proxy-addressing.md`.
 */
export function clientAddressFromHeaders(
  header: (name: string) => string | undefined,
  remoteAddress: string | undefined,
  trustProxy: boolean,
): string {
  let address: string | undefined
  if (trustProxy) {
    address =
      lastForwardedEntry(header("x-forwarded-for")) ??
      trimmedHeader(header("x-real-ip"))
  }
  // Never return an empty string, and never let a header grow the throttle map.
  return (address ?? remoteAddress ?? "").slice(0, MAX_ADDRESS_LENGTH) || "local"
}

export function clientAddress(c: Context<AppEnv>, trustProxy: boolean): string {
  return clientAddressFromHeaders(
    (name) => c.req.header(name),
    c.env?.remoteAddress,
    trustProxy,
  )
}

export function authSettings(config: EnvConfig): AuthSettings {
  return {
    mode: config.AUTH_MODE,
    user: config.OPENCHAT_USER,
    password: config.OPENCHAT_PASSWORD,
    passwordHash: config.OPENCHAT_PASSWORD_HASH,
    secret: config.SESSION_SECRET,
    ttlSeconds: config.SESSION_TTL_SECONDS,
    secureCookie: config.COOKIE_SECURE,
    identityHeader: config.AUTH_IDENTITY_HEADER,
    trustedProxy: config.AUTH_HEADER_TRUSTED_PROXY,
  }
}

/**
 * Runs before authentication so oversized or cross-origin requests never
 * reach a route handler.
 */
export function registerRequestGuards(app: Hono<AppEnv>): void {
  app.use("/api/*", async (c, next) => {
    if (!SAFE_METHODS.has(c.req.method) && isCrossOrigin(c)) {
      return jsonError(c, 403, "cross_origin", "Cross-origin request rejected")
    }
    if (isJsonEndpoint(c) && !hasJsonContentType(c)) {
      return jsonError(c, 415, "unsupported_media_type", "Content-Type must be application/json")
    }
    const declared = declaredContentLength(c)
    if (declared !== undefined && declared > bodyCap(c.req.path)) {
      return payloadTooLarge(c, bodyCap(c.req.path))
    }
    await next()
  })
}

export interface AuthGuardDeps {
  config: EnvConfig
  loginThrottle: FixedWindowThrottle
  /** Account store; session mode loads the cookie's account from it. */
  accounts?: AccountStore
  /**
   * Called for every authenticated request before its handler: the app keeps
   * one lazily created event hub per principal (#99).
   */
  ensurePrincipal?: (principal: string) => void
  /** JIT account creation from the gate's group claim (#204); absent = off. */
  headerSignup?: HeaderSignup
}

export type AuthenticationCheck =
  | { authenticated: true; user: string; account?: SessionAccount }
  | { authenticated: false; status: 401; code?: string }
  | { authenticated: false; status: 429; retryAfterSeconds: number }

/**
 * The one authentication predicate, shared by the Hono middleware and the
 * node adapter's pre-buffering gate. Basic mode shares the login budget:
 * check the throttle first, record a failure, reset on success — exactly one
 * of those outcomes per call, whichever caller runs it. Callers that run this
 * before buffering a body must not call it again for the same failure: the
 * adapter answers 401/429 itself and never reaches the middleware.
 */
export function checkAuthentication(
  request: Request,
  settings: AuthSettings,
  deps: AuthGuardDeps,
  remoteAddress?: string,
): AuthenticationCheck {
  let address: string | undefined
  if (settings.mode === "basic") {
    address = clientAddressFromHeaders(
      (name) => request.headers.get(name) ?? undefined,
      remoteAddress,
      deps.config.TRUST_PROXY,
    )
    const throttle = deps.loginThrottle.check(address)
    if (throttle.limited) {
      return { authenticated: false, status: 429, retryAfterSeconds: throttle.retryAfterSeconds }
    }
  }

  // Header mode has no password oracle, so it shares neither the address
  // throttle nor the client-controlled XFF key. The only address it reads is
  // the direct socket peer passed in by the node adapter/Hono binding.
  const authenticated = authenticate(
    request,
    settings,
    deps.accounts,
    undefined,
    settings.mode === "header" ? remoteAddress : undefined,
  )
  if (!authenticated) {
    if (address !== undefined) deps.loginThrottle.record(address)
    return {
      authenticated: false,
      status: 401,
      ...(settings.mode === "header" ? { code: HEADER_AUTH_FAILURE_CODE } : {}),
    }
  }
  if (address !== undefined) deps.loginThrottle.reset(address)
  return { authenticated: true, user: authenticated.user, account: authenticated.account }
}

/**
 * `/login?from=<callback path+query>` for the bounce above. The raw
 * request URL keeps the exact query spelling Google sent; the login page
 * re-validates `from` as a same-origin path before navigating to it.
 */
function googleCallbackLoginLocation(rawUrl: string, fallbackPath: string): string {
  let target = fallbackPath
  try {
    const url = new URL(rawUrl)
    target = `${url.pathname}${url.search}`
  } catch {
    // Unparseable request URL: the decoded path alone is the safe target.
  }
  return `/login?from=${encodeURIComponent(target)}`
}

/**
 * Admin gate for management routes (slice C): only `super-admin` and `admin`
 * accounts pass. Basic mode has no account - the single environment
 * credential is the owner, so it stays allowed there.
 */
export function requireAdmin(c: Context<AppEnv>): Response | null {
  const account = c.get("account")
  if (account && account.role !== "super-admin" && account.role !== "admin") {
    return jsonError(c, 403, "forbidden", "Administrator role required")
  }
  return null
}

/** The narrower gate for deployment-level actions such as role assignment. */
export function requireSuperAdmin(c: Context<AppEnv>): Response | null {
  const account = c.get("account")
  if (account && account.role !== "super-admin") {
    return jsonError(c, 403, "forbidden", "Super-admin role required")
  }
  return null
}

/**
 * `AUTH_MODE=basic` is kept for scripted deployments (a cron job or a health
 * probe that can send an `Authorization` header); production runs session mode.
 * Basic verifies the header on every `/api/*` request, so it shares the login
 * budget: otherwise any route would be an unthrottled credential oracle.
 */
export function registerAuthentication(
  app: Hono<AppEnv>,
  settings: AuthSettings,
  deps: AuthGuardDeps,
): void {
  app.use("/api/*", async (c, next) => {
    if (c.req.path === LOGIN_PATH || c.req.path === INVITE_ACCEPT_PATH) {
      await next()
      return
    }
    // A shared chat is a bearer-token read, not a session: the token is the
    // credential and the route resolves it itself (#58). Only the exact
    // public prefix is exempt, never the owner's /api/shares routes.
    if (isPublicSharePath(c.req.method, c.req.path)) {
      await next()
      return
    }

    let result = checkAuthentication(c.req.raw, settings, deps, c.env?.remoteAddress)
    // Header mode only: an unknown identity in the signup group is provisioned
    // once, then authenticated again; everything else stays the ordinary 401.
    if (!result.authenticated && deps.headerSignup) {
      const address = clientAddress(c, deps.config.TRUST_PROXY)
      const attempt = await deps.headerSignup.provision(c.req.raw, c.env?.remoteAddress, address)
      if (attempt.outcome === "throttled") {
        c.header("Retry-After", String(attempt.retryAfterSeconds))
        return jsonError(c, 429, "too_many_requests", "Too many sign-up attempts")
      }
      if (attempt.outcome === "refused") return jsonError(c, 409, "conflict", attempt.message)
      if (attempt.outcome === "retry") {
        result = checkAuthentication(c.req.raw, settings, deps, c.env?.remoteAddress)
      }
    }
    if (!result.authenticated) {
      // Google callback bounce (F1): an expired session must not dead-end
      // Google's top-level redirect on a raw 401 with the binding cookie
      // left behind. In session mode a GET callback bounces to /login with
      // the callback path+query preserved in `from`, so signing in
      // full-navigates back to it (exact callback pathname only — the SPA
      // has no callback route) while code/state and the hash-only, 600 s
      // cookie are still valid. The state cookie is deliberately NOT
      // cleared here —
      // clearing would break the re-hit. Basic mode keeps the 401
      // challenge: the browser prompt re-presents the same URL. Every
      // other gated path keeps the JSON 401/429 below.
      if (
        settings.mode === "session" &&
        result.status === 401 &&
        c.req.method === "GET" &&
        c.req.path === GOOGLE_CALLBACK_PATH
      ) {
        c.header("Cache-Control", "no-store")
        c.header("Referrer-Policy", "no-referrer")
        return c.redirect(googleCallbackLoginLocation(c.req.url, c.req.path), 302)
      }
      if (result.status === 429) {
        c.header("Retry-After", String(result.retryAfterSeconds))
        return jsonError(c, 429, "too_many_requests", "Too many failed login attempts")
      }
      if (settings.mode === "basic") {
        c.header("WWW-Authenticate", 'Basic realm="OpenChat"')
      }
      return jsonError(
        c,
        401,
        result.code ?? "unauthorized",
        settings.mode === "header" ? "No account for this identity" : "Authentication required",
      )
    }
    c.set("user", result.user)
    if (result.account) c.set("account", result.account)
    // Per-request Hans identity (#99): every Hans call made while serving
    // this request carries the authenticated principal. Inbound browser
    // headers are never consulted, so a client cannot inject identity.
    await runWithHansUser(result.user, async () => {
      // The principal's event hub must exist before its routes run: the SSE
      // route subscribes to it and the hub's observer drives fallback.
      deps.ensurePrincipal?.(result.user)
      await next()
    })
  })
}
