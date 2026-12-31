import { GOOGLE_MESSAGES, GoogleError } from "../errors"
import type { Auditor } from "../audit"
import {
  GOOGLE_SCOPES,
  shortScope,
  type OAuthRefresher,
  type OAuthClientKind,
  type TokenGrant,
} from "./oauth"
import type { StoredTokens, TokenStore } from "./token-store"

export type { OAuthRefresher } from "./oauth"

/**
 * The token boundary of the Google service (#106, decision 6: no access-token
 * HTTP route in v1). Every Google API call inside this process asks the
 * `TokenSource` for a short-lived access token:
 *
 * - scope check first: a stored grant that misses one of the three required
 *   scopes is persisted as `needsAuth` and refused without a network call;
 * - cached access tokens are reused until `skewMs` before expiry;
 * - concurrent callers share one refresh (single flight), so a burst never
 *   burns the refresh grant several times;
 * - `invalid_grant` (dead/revoked grant) is persisted as `needsAuth`;
 * - network errors and Google 5xx/429 stay `unavailable` and never persist
 *   `needsAuth` — a transient outage must not force a reconnect.
 */
export interface TokenSourceOptions {
  store: TokenStore
  oauth: OAuthRefresher
  now?: () => number
  skewMs?: number
  requiredScopes?: readonly string[]
  webConfigured?: boolean
  desktopConfigured?: boolean
  clientIds?: Partial<Record<OAuthClientKind, string>>
  audit?: Auditor
}

function needsAuth(): GoogleError {
  return new GoogleError("needs_auth", GOOGLE_MESSAGES.needsAuth)
}

function unavailable(): GoogleError {
  return new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
}

function notConfigured(): GoogleError {
  return new GoogleError("not_configured", GOOGLE_MESSAGES.notConfigured)
}

export class TokenSource {
  private readonly store: TokenStore
  private readonly oauth: OAuthRefresher
  private readonly now: () => number
  private readonly skewMs: number
  private readonly requiredScopes: readonly string[]
  private readonly webConfigured: boolean
  private readonly desktopConfigured: boolean
  private readonly audit?: Auditor
  private readonly clientIds?: Partial<Record<OAuthClientKind, string>>
  private inflight: { generation: number; promise: Promise<string> } | null = null

  constructor(options: TokenSourceOptions) {
    this.store = options.store
    this.oauth = options.oauth
    this.now = options.now ?? (() => Date.now())
    this.skewMs = options.skewMs ?? 60_000
    this.requiredScopes = options.requiredScopes ?? GOOGLE_SCOPES
    this.webConfigured = options.webConfigured ?? true
    this.desktopConfigured = options.desktopConfigured ?? true
    this.audit = options.audit
    this.clientIds = options.clientIds
  }

  /** True when every required scope is in the stored grant. */
  scopesCovered(tokens: StoredTokens): boolean {
    const granted = new Set(tokens.scopes.map(shortScope))
    return this.requiredScopes.every((scope) => granted.has(shortScope(scope)))
  }

  private async persistNeedsAuth(generation: number): Promise<void> {
    const saved = await this.store.updateCurrent(generation, (current) =>
      ({ ...current, needsAuth: true, accessToken: null, accessExpiresAt: null }),
    )
    // A superseded grant must not mark the newly connected tool needs_auth.
    if (saved === null) throw unavailable()
  }

  private async requireScopes(tokens: StoredTokens, generation: number): Promise<void> {
    if (this.scopesCovered(tokens)) return
    await this.persistNeedsAuth(generation)
    this.audit?.("token", "needs_auth")
    throw needsAuth()
  }

  private async refresh(tokens: StoredTokens, generation: number): Promise<string> {
    // A refresh binds to the grant's client (unmarked grants bind to Web).
    // Without that client's credentials the attempt must fail
    // not_configured up front instead of burning a token-endpoint call that
    // Google would reject as invalid_request.
    const kind = tokens.client ?? "web"
    if (kind === "desktop" && !this.desktopConfigured) throw notConfigured()
    if (kind === "web" && !this.webConfigured) throw notConfigured()
    const refreshToken = tokens.refreshToken
    if (refreshToken === null) {
      await this.persistNeedsAuth(generation)
      throw needsAuth()
    }
    let grant: TokenGrant
    try {
      grant = await this.oauth.refresh(refreshToken, tokens.client ?? "web")
    } catch (error) {
      if ((await this.store.snapshot()).generation !== generation) throw unavailable()
      if (error instanceof GoogleError && error.code === "invalid_grant") {
        await this.persistNeedsAuth(generation)
        this.audit?.("token", "needs_auth")
        throw needsAuth()
      }
      // Network, timeout, 5xx and anything unexpected: unavailable, and the
      // stored grant stays untouched so a later attempt can still refresh.
      // A missing client configuration keeps its own code so the real cause
      // is not hidden behind "unavailable".
      this.audit?.("token", "unavailable")
      if (
        error instanceof GoogleError &&
        (error.code === "unavailable" || error.code === "not_configured")
      ) {
        throw error
      }
      throw unavailable()
    }
    if (grant.scopes.length > 0) {
      const granted = new Set(grant.scopes.map(shortScope))
      const missing = this.requiredScopes.some((scope) => !granted.has(shortScope(scope)))
      if (missing) {
        await this.persistNeedsAuth(generation)
        this.audit?.("token", "needs_auth")
        throw needsAuth()
      }
    }
    const expiresAt = this.now() + grant.expiresInSeconds * 1000
    const saved = await this.store.updateCurrent(generation, (current) => {
      return {
        ...current,
        accessToken: grant.accessToken,
        accessExpiresAt: expiresAt,
        refreshToken: grant.refreshToken ?? current.refreshToken,
        scopes: grant.scopes.length > 0 ? grant.scopes : current.scopes,
        needsAuth: false,
      }
    })
    if (saved === null) throw unavailable()
    this.audit?.("token", "refreshed")
    return grant.accessToken
  }

  /** One fresh-or-cached access token; throws a fixed auth/configuration code. */
  async accessToken(): Promise<string> {
    const { tokens, generation } = await this.store.snapshot()
    // Missing OAuth credentials make grants bound to that client unusable,
    // including cached access tokens. Never fall back across client kinds.
    // An unmarked grant is legacy (Web-minted records store no marker;
    // pre-marker CLI imports are unmarked too): like main (#288) it stays
    // usable from cache, and a refresh binds to the Web client, failing
    // not_configured only when a refresh is needed without one.
    if (!this.webConfigured && tokens === null) {
      throw notConfigured()
    }
    if (tokens === null) throw needsAuth()
    if (tokens.client === "desktop" && !this.desktopConfigured) throw notConfigured()
    if (tokens.oauthClientId !== undefined && this.clientIds !== undefined) {
      const kind = tokens.client ?? "web"
      const configured = this.clientIds[kind]
      if (!configured) throw notConfigured()
      if (configured !== tokens.oauthClientId) throw needsAuth()
    }
    if (tokens.needsAuth) throw needsAuth()
    if (!this.scopesCovered(tokens)) await this.requireScopes(tokens, generation)
    if (
      tokens.accessToken !== null &&
      tokens.accessExpiresAt !== null &&
      tokens.accessExpiresAt - this.skewMs > this.now()
    ) {
      return tokens.accessToken
    }
    if (this.inflight?.generation === generation) return this.inflight.promise
    const run = this.refresh(tokens, generation).finally(() => {
      if (this.inflight?.promise === run) this.inflight = null
    })
    this.inflight = { generation, promise: run }
    return run
  }
}
