import type { Context, Hono } from "hono"
import { GOOGLE_MESSAGES, GoogleError, googleErrorStatus } from "../errors"
import type { Auditor } from "../audit"
import { fetchAccountLabel } from "../google/account"
import type { GoogleApiClient } from "../google/client"
import {
  GOOGLE_SCOPES,
  buildLoginUrl,
  shortScope,
  validateRedirectUri,
  type OAuthClient,
} from "../auth/oauth"
import type { StateStore } from "../auth/state-store"
import type { TokenStore } from "../auth/token-store"
import type { FixedWindowThrottle } from "../throttle"
import { bearerToken, constantTimeTokenEqual } from "./auth"

/**
 * `/internal/google/*` (#106): the BFF-facing surface.
 *
 * - Every route is behind the shared bearer (constant-time compare).
 * - Answers are hand-shaped: status carries `{state, account, scopes}` only,
 *   actions carry `{ok}` or `{url}`. No token, code, verifier or Google text
 *   ever crosses.
 * - Callback state is consumed *before* the code exchange (single use), and
 *   the exchange's redirect_uri is the one bound to that state.
 */
export interface InternalGoogleDeps {
  internalToken: string
  clientId: string
  allowedOrigins: readonly string[]
  store: TokenStore
  state: StateStore
  oauth: OAuthClient
  apiClient: GoogleApiClient
  audit: Auditor
  loginThrottle: FixedWindowThrottle
  callbackThrottle: FixedWindowThrottle
  now?: () => number
  authUrl?: string
}

const MAX_CODE_LENGTH = 4096
const MIN_STATE_LENGTH = 8
const MAX_STATE_LENGTH = 256
const MAX_BODY_CHARS = 16 * 1024
const BAD_CHARS = /[\s\u0000-\u001f\u007f]/

function fail(c: Context, error: GoogleError): Response {
  c.header("Cache-Control", "no-store")
  return c.json({ error: { code: error.code } }, googleErrorStatus(error.code) as 400)
}

function invalid(): GoogleError {
  return new GoogleError("invalid_request", GOOGLE_MESSAGES.badCallback)
}

async function readBody(c: Context): Promise<Record<string, unknown> | null> {
  const text = await c.req.text()
  if (text.length === 0) return {}
  if (text.length > MAX_BODY_CHARS) return null
  try {
    const parsed = JSON.parse(text) as unknown
    return typeof parsed === "object" && parsed !== null
      ? (parsed as Record<string, unknown>)
      : null
  } catch {
    return null
  }
}

function bounded(value: unknown, min: number, max: number): string | null {
  if (typeof value !== "string") return null
  if (value.length < min || value.length > max || BAD_CHARS.test(value)) return null
  return value
}

function throttled(c: Context, throttle: FixedWindowThrottle): Response | null {
  const status = throttle.check("internal")
  if (status.limited) {
    c.header("Retry-After", String(status.retryAfterSeconds))
    return fail(c, new GoogleError("throttled", GOOGLE_MESSAGES.throttled))
  }
  throttle.record("internal")
  return null
}

export function registerInternalGoogleRoutes(app: Hono, deps: InternalGoogleDeps): void {
  const now = deps.now ?? (() => Date.now())

  app.use("/internal/google/*", async (c, next) => {
    const presented = bearerToken(c.req.header("authorization"))
    if (!constantTimeTokenEqual(presented, deps.internalToken)) {
      c.header("WWW-Authenticate", 'Bearer realm="google-service"')
      c.header("Cache-Control", "no-store")
      deps.audit("api", "denied")
      return c.json({ error: { code: "unauthorized" } }, 401)
    }
    await next()
  })

  app.get("/internal/google/status", async (c) => {
    c.header("Cache-Control", "no-store")
    const tokens = await deps.store.load()
    if (tokens === null) return c.json({ state: "disconnected", account: null, scopes: [] })
    const scopes = tokens.scopes.map(shortScope)
    if (tokens.needsAuth) {
      return c.json({ state: "needs_auth", account: tokens.account, scopes })
    }
    return c.json({ state: "connected", account: tokens.account, scopes })
  })

  app.post("/internal/google/login-url", async (c) => {
    const limited = throttled(c, deps.loginThrottle)
    if (limited) return limited
    const body = await readBody(c)
    if (body === null) return fail(c, invalid())
    let redirectUri: string
    try {
      redirectUri = validateRedirectUri(
        typeof body.redirectUri === "string" ? body.redirectUri : "",
        deps.allowedOrigins,
      )
    } catch (error) {
      if (error instanceof GoogleError) return fail(c, error)
      throw error
    }
    const { state, challenge } = deps.state.create(redirectUri)
    const url = buildLoginUrl({
      clientId: deps.clientId,
      redirectUri,
      state,
      challenge,
      authUrl: deps.authUrl,
    })
    deps.audit("oauth", "started")
    c.header("Cache-Control", "no-store")
    return c.json({ url })
  })

  app.post("/internal/google/callback", async (c) => {
    const limited = throttled(c, deps.callbackThrottle)
    if (limited) return limited
    const body = await readBody(c)
    if (body === null) return fail(c, invalid())
    // Exactly code+state: any extra key is a caller bug or a probe, refused
    // before the state is consumed.
    if (Object.keys(body).some((key) => key !== "code" && key !== "state")) {
      return fail(c, invalid())
    }
    const code = bounded(body.code, 1, MAX_CODE_LENGTH)
    const state = bounded(body.state, MIN_STATE_LENGTH, MAX_STATE_LENGTH)
    if (code === null || state === null) return fail(c, invalid())

    // Single use: the entry is gone before any exchange starts, so a replay
    // (even a parallel one) can never reuse the verifier.
    const pending = deps.state.consume(state)
    if (pending === null) {
      deps.audit("oauth", "invalid")
      return fail(c, invalid())
    }
    try {
      const grant = await deps.oauth.exchangeCode({
        code,
        verifier: pending.verifier,
        redirectUri: pending.redirectUri,
      })
      const scopes =
        grant.scopes.length > 0 ? grant.scopes : [...GOOGLE_SCOPES]
      const granted = new Set(scopes.map(shortScope))
      if (!GOOGLE_SCOPES.every((scope) => granted.has(shortScope(scope)))) {
        deps.audit("oauth", "invalid")
        return fail(c, invalid())
      }
      // Display data only, fetched outside the store queue.
      const account = await fetchAccountLabel(deps.apiClient, grant.accessToken)
      // Read-modify-write inside the store's queue: a concurrent TokenSource
      // refresh (or needsAuth persist) cannot be lost between load and save.
      const saved = await deps.store.update((existing) => {
        const refreshToken = grant.refreshToken ?? existing?.refreshToken ?? null
        if (refreshToken === null) return null
        return {
          refreshToken,
          accessToken: grant.accessToken,
          accessExpiresAt: now() + grant.expiresInSeconds * 1000,
          scopes,
          account,
          needsAuth: false,
          updatedAt: now(),
        }
      })
      if (saved === null) {
        deps.audit("oauth", "invalid")
        return fail(c, invalid())
      }
    } catch (error) {
      if (error instanceof GoogleError && error.code === "unavailable") {
        deps.audit("oauth", "unavailable")
        return fail(c, error)
      }
      // invalid_grant / invalid_request / needs_auth: one fixed callback code.
      deps.audit("oauth", "invalid")
      return fail(c, invalid())
    }
    deps.audit("oauth", "connected")
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true })
  })

  app.post("/internal/google/disconnect", async (c) => {
    const tokens = await deps.store.load()
    const target = tokens?.refreshToken ?? tokens?.accessToken ?? null
    if (target !== null) {
      try {
        await deps.oauth.revoke(target)
      } catch {
        // Revocation failed (network/5xx): the local grant is still deleted,
        // so the service forgets the token; Google's copy is the owner's to
        // revoke from their account page.
        deps.audit("oauth", "unavailable")
      }
    }
    await deps.store.delete()
    deps.audit("oauth", "disconnected")
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true })
  })
}
