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
  type OAuthRefresher,
} from "../auth/oauth"
import type { StateStore } from "../auth/state-store"
import type { TokenStore } from "../auth/token-store"
import type { ImportTokenStore } from "../import/import-token"
import type { FixedWindowThrottle } from "../throttle"
import { bearerToken, constantTimeTokenEqual } from "./auth"

/**
 * CLI-fallback import (#106 slice C, decision 8): the pending single-use
 * token, plus the refresher that redeems an imported refresh token with the
 * Desktop client (it was minted there; the Web client cannot refresh it).
 */
export interface GoogleImportDeps {
  tokens: ImportTokenStore
  oauth: OAuthRefresher
}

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
  /**
   * False when no Web OAuth client is configured (#288): status then reads
   * `not_configured` for absent/Web-bound grants and login-url answers the
   * fixed `not_configured` refusal instead of building a URL with an empty
   * client. Desktop grants are checked against `desktopConfigured` separately.
   */
  configured?: boolean
  /** False when the optional Desktop OAuth pair is absent. */
  desktopConfigured?: boolean
  desktopClientId?: string | null
  allowedOrigins: readonly string[]
  store: TokenStore
  state: StateStore
  oauth: OAuthClient
  /** Absent in tests that do not touch the import route. */
  import?: GoogleImportDeps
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
/** A Google refresh token is opaque; the bounds are shape, not content. */
const MIN_REFRESH_TOKEN_LENGTH = 10
const MAX_REFRESH_TOKEN_LENGTH = 4096
/** The minted import token is 43 base64url chars; leave room for rotation. */
const MIN_IMPORT_TOKEN_LENGTH = 16
const MAX_IMPORT_TOKEN_LENGTH = 512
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
    const desktopConfigured = deps.desktopConfigured !== false
    const webConfigured = deps.configured !== false
    if (tokens?.client === "desktop" && !desktopConfigured) {
      return c.json({
        state: "not_configured",
        account: null,
        scopes: [],
        configuration: { missingClient: "desktop" },
      })
    }
    // No stored grant at all: the honest answer without a Web client is the
    // instance setup state (#288). A stored grant without an explicit
    // Desktop marker (Web-minted records store no marker; legacy CLI imports
    // predate it) outranks the missing Web client, as on main (#288);
    // refreshing it binds to the Web client and fails not_configured only
    // when a refresh is actually needed without one.
    if (!webConfigured && tokens === null) {
      return c.json({
        state: "not_configured",
        account: null,
        scopes: [],
        configuration: { missingClient: "web" },
      })
    }
    if (tokens === null) {
      return c.json({ state: "disconnected", account: null, scopes: [] })
    }
    const scopes = tokens.scopes.map(shortScope)
    const boundId = tokens.client === "desktop" ? deps.desktopClientId : deps.clientId
    if (tokens.oauthClientId !== undefined && !boundId) {
      return c.json({ state: "not_configured", account: null, scopes: [], configuration: { missingClient: tokens.client ?? "web" } })
    }
    if (tokens.needsAuth || (tokens.oauthClientId !== undefined && tokens.oauthClientId !== boundId)) {
      return c.json({
        state: "needs_auth",
        account: tokens.account,
        scopes,
        ...(deps.configured === false && tokens.client === "desktop"
          ? { recovery: "desktop_import" }
          : {}),
      })
    }
    return c.json({ state: "connected", account: tokens.account, scopes })
  })

  app.post("/internal/google/login-url", async (c) => {
    const limited = throttled(c, deps.loginThrottle)
    if (limited) return limited
    if (deps.configured === false) {
      deps.audit("oauth", "not_configured")
      return fail(c, new GoogleError("not_configured", GOOGLE_MESSAGES.notConfigured))
    }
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
    const { generation } = await deps.store.snapshot()
    const { state, challenge } = deps.state.create(redirectUri, generation)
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
    if (pending === null || pending.grantGeneration === undefined) {
      deps.audit("oauth", "invalid")
      return fail(c, invalid())
    }
    try {
      if ((await deps.store.snapshot()).generation !== pending.grantGeneration) return fail(c, invalid())
      const grant = await deps.oauth.exchangeCode({
        code,
        verifier: pending.verifier,
        redirectUri: pending.redirectUri,
      })
      if ((await deps.store.snapshot()).generation !== pending.grantGeneration) return fail(c, invalid())
      const scopes =
        grant.scopes.length > 0 ? grant.scopes : [...GOOGLE_SCOPES]
      const granted = new Set(scopes.map(shortScope))
      if (!GOOGLE_SCOPES.every((scope) => granted.has(shortScope(scope)))) {
        deps.audit("oauth", "invalid")
        return fail(c, invalid())
      }
      // Gmail/Calendar labels are display data, not immutable subjects.
      // Without a newly issued refresh grant we cannot prove same principal
      // and OAuth client, even if a displayed address happens to match.
      if (grant.refreshToken === null) {
        deps.audit("oauth", "invalid")
        return fail(c, new GoogleError("needs_auth", GOOGLE_MESSAGES.needsAuth))
      }
      const account = await fetchAccountLabel(deps.apiClient, grant.accessToken)
      const saved = await deps.store.replaceCurrent(pending.grantGeneration, {
        refreshToken: grant.refreshToken,
        accessToken: grant.accessToken,
        accessExpiresAt: now() + grant.expiresInSeconds * 1000,
        scopes,
        account,
        needsAuth: false,
        oauthClientId: deps.clientId,
        updatedAt: now(),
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
    await deps.store.disconnect(async (tokens) => {
      const target = tokens?.refreshToken ?? tokens?.accessToken ?? null
      if (target === null) return
      try {
        await deps.oauth.revoke(target)
      } catch {
        // Local deletion is already committed. Do not retain credentials on
        // a remote revocation failure; owner may revoke from their account.
        deps.audit("oauth", "unavailable")
      }
    })
    deps.audit("oauth", "disconnected")
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true })
  })

  // Only the running service mints; the internal bearer never receives the
  // token itself. The service-local CLI still needs the private volume.
  app.post("/internal/google/import-token", async (c) => {
    const limited = throttled(c, deps.loginThrottle)
    if (limited) return limited
    const body = await readBody(c)
    if (body === null || Object.keys(body).length !== 0) return fail(c, invalid())
    const imported = deps.import
    if (imported === undefined) return fail(c, new GoogleError("not_configured", GOOGLE_MESSAGES.notConfigured))
    try {
      await deps.store.withCurrentGeneration((generation) => imported.tokens.mint(generation))
    } catch {
      return fail(c, new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable))
    }
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true })
  })

  /**
   * CLI-fallback import: one refresh token, behind the single-use import
   * token. The pending token is consumed before the Google call, so a
   * failure (network included) can never be retried with the same import
   * token - the operator mints a new one. The answer is `{ok}` only; the
   * refresh token is never echoed.
   */
  app.post("/internal/google/import", async (c) => {
    const limited = throttled(c, deps.callbackThrottle)
    if (limited) return limited
    const body = await readBody(c)
    if (body === null || Object.keys(body).some((key) => key !== "refreshToken")) {
      return fail(c, invalid())
    }
    const refreshToken = bounded(
      body.refreshToken,
      MIN_REFRESH_TOKEN_LENGTH,
      MAX_REFRESH_TOKEN_LENGTH,
    )
    const presented = bounded(
      c.req.header("x-import-token"),
      MIN_IMPORT_TOKEN_LENGTH,
      MAX_IMPORT_TOKEN_LENGTH,
    )
    if (refreshToken === null || presented === null) return fail(c, invalid())
    const imported = deps.import
    if (imported === undefined) {
      deps.audit("import", "denied")
      return fail(c, new GoogleError("not_configured", GOOGLE_MESSAGES.notConfigured))
    }
    const { generation, outcome } = await deps.store.withCurrentGeneration(async (generation) => ({
      generation, outcome: await imported.tokens.consume(presented, generation),
    }))
    if (outcome !== "ok") {
      deps.audit("import", "denied")
      c.header("WWW-Authenticate", 'Bearer realm="google-service"')
      c.header("Cache-Control", "no-store")
      return c.json({ error: { code: "unauthorized" } }, 401)
    }
    let grant
    try {
      if ((await deps.store.snapshot()).generation !== generation) return fail(c, invalid())
      grant = await imported.oauth.refresh(refreshToken, "desktop")
    } catch (error) {
      if (error instanceof GoogleError && error.code === "unavailable") {
        deps.audit("import", "unavailable")
        return fail(c, error)
      }
      if (error instanceof GoogleError && error.code === "not_configured") {
        deps.audit("import", "denied")
        return fail(c, error)
      }
      // invalid_grant / invalid_request: one fixed refusal, no upstream text.
      deps.audit("import", "invalid")
      return fail(c, invalid())
    }
    const scopes = grant.scopes.length > 0 ? grant.scopes : [...GOOGLE_SCOPES]
    const granted = new Set(scopes.map(shortScope))
    if (!GOOGLE_SCOPES.every((scope) => granted.has(shortScope(scope)))) {
      deps.audit("import", "invalid")
      return fail(c, invalid())
    }
    const account = await fetchAccountLabel(deps.apiClient, grant.accessToken)
    const saved = await deps.store.replaceCurrent(generation, {
      refreshToken: grant.refreshToken ?? refreshToken,
      accessToken: grant.accessToken,
      accessExpiresAt: now() + grant.expiresInSeconds * 1000,
      scopes,
      account,
      needsAuth: false,
      client: "desktop",
      ...(deps.desktopClientId ? { oauthClientId: deps.desktopClientId } : {}),
      updatedAt: now(),
    })
    if (saved === null) return fail(c, invalid())
    deps.audit("import", "ok")
    c.header("Cache-Control", "no-store")
    return c.json({ ok: true })
  })
}
