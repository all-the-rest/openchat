import { GOOGLE_MESSAGES, GoogleError } from "../errors"

/**
 * Google OAuth client (#106): authorization URL construction, redirect
 * validation, code exchange, refresh and revocation with raw `fetch`
 * (injected in tests; no `googleapis` dependency).
 *
 * The authorization request is pinned to the least-privilege scope set,
 * `access_type=offline` (a refresh token) and `prompt=consent` (re-consent on
 * reconnect); PKCE S256 is always used and no `nonce`/`openid` is requested.
 * Revocation sends the token in the POST body, never the URL. Google's error
 * text is never surfaced: responses map to fixed error codes.
 */
export const GOOGLE_AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token"
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke"
export const GOOGLE_CALLBACK_PATH = "/api/auth/google/callback"
export const GOOGLE_SCOPE_PREFIX = "https://www.googleapis.com/auth/"
export const GOOGLE_SCOPES = [
  `${GOOGLE_SCOPE_PREFIX}gmail.modify`,
  `${GOOGLE_SCOPE_PREFIX}calendar.events`,
  `${GOOGLE_SCOPE_PREFIX}calendar.calendarlist.readonly`,
] as const

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

/** Which OAuth client minted a grant; refresh tokens are bound to it. */
export type OAuthClientKind = "web" | "desktop"

/** The refresh seam: web tokens by default, imported ones with the Desktop client. */
export interface OAuthRefresher {
  refresh(refreshToken: string, client?: OAuthClientKind): Promise<TokenGrant>
}

export interface TokenGrant {
  accessToken: string
  /** Present on the first consent; refresh answers usually omit it. */
  refreshToken: string | null
  expiresInSeconds: number
  /** Full scope URLs as Google reported them; empty when omitted. */
  scopes: string[]
}

export interface OAuthClientOptions {
  clientId: string
  clientSecret: string
  fetch?: FetchLike
  timeoutMs?: number
  authUrl?: string
  tokenUrl?: string
  revokeUrl?: string
}

const MAX_REDIRECT_LENGTH = 2048
const DEFAULT_TIMEOUT_MS = 10_000
const BAD_CHARS = /[\s\u0000-\u001f\u007f\\]/

/** Strips Google's scope URL prefix; unknown values pass through unchanged. */
export function shortScope(scope: string): string {
  return scope.startsWith(GOOGLE_SCOPE_PREFIX) ? scope.slice(GOOGLE_SCOPE_PREFIX.length) : scope
}

/**
 * Validates the BFF-derived `redirect_uri`: exact origin from the allowed
 * list, exact callback path, no userinfo/query/fragment, bounded length and
 * no control characters. Returns the normalized `origin + path`.
 *
 * `http` is accepted only for local development: `loadGoogleEnv` refuses
 * non-https allowed origins when `NODE_ENV=production`, so a production
 * callback is always https.
 */
export function validateRedirectUri(raw: string, allowedOrigins: readonly string[]): string {
  if (raw.length === 0 || raw.length > MAX_REDIRECT_LENGTH || BAD_CHARS.test(raw)) {
    throw new GoogleError("invalid_request", GOOGLE_MESSAGES.invalidRequest)
  }
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new GoogleError("invalid_request", GOOGLE_MESSAGES.invalidRequest)
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username ||
    parsed.password ||
    parsed.search ||
    parsed.hash ||
    parsed.pathname !== GOOGLE_CALLBACK_PATH ||
    !allowedOrigins.includes(parsed.origin)
  ) {
    throw new GoogleError("invalid_request", GOOGLE_MESSAGES.invalidRequest)
  }
  return `${parsed.origin}${parsed.pathname}`
}

export function buildLoginUrl(input: {
  clientId: string
  redirectUri: string
  state: string
  challenge: string
  authUrl?: string
}): string {
  const url = new URL(input.authUrl ?? GOOGLE_AUTH_URL)
  url.searchParams.set("client_id", input.clientId)
  url.searchParams.set("redirect_uri", input.redirectUri)
  url.searchParams.set("response_type", "code")
  url.searchParams.set("scope", GOOGLE_SCOPES.join(" "))
  url.searchParams.set("access_type", "offline")
  url.searchParams.set("prompt", "consent")
  url.searchParams.set("state", input.state)
  url.searchParams.set("code_challenge", input.challenge)
  url.searchParams.set("code_challenge_method", "S256")
  return url.toString()
}

function optionalString(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null
}

export class OAuthClient {
  private readonly clientId: string
  private readonly clientSecret: string
  private readonly fetchImpl: FetchLike
  private readonly timeoutMs: number
  private readonly tokenUrl: string
  private readonly revokeUrl: string

  constructor(options: OAuthClientOptions) {
    this.clientId = options.clientId
    this.clientSecret = options.clientSecret
    this.fetchImpl = options.fetch ?? fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.tokenUrl = options.tokenUrl ?? GOOGLE_TOKEN_URL
    this.revokeUrl = options.revokeUrl ?? GOOGLE_REVOKE_URL
  }

  private async postForm(url: string, fields: Record<string, string>): Promise<Response> {
    try {
      return await this.fetchImpl(url, {
        method: "POST",
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams(fields).toString(),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      // Network error or timeout: unavailable, never needs_auth.
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
  }

  private async readGrant(response: Response): Promise<TokenGrant> {
    let raw: unknown = null
    try {
      raw = (await response.json()) as unknown
    } catch {
      // A malformed body is handled below by status.
    }
    const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
    if (!response.ok) {
      if (record.error === "invalid_grant") {
        throw new GoogleError("invalid_grant", GOOGLE_MESSAGES.invalidGrant)
      }
      if (response.status >= 500 || response.status === 429) {
        throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
      }
      throw new GoogleError("invalid_request", GOOGLE_MESSAGES.invalidRequest)
    }
    const accessToken = optionalString(record.access_token)
    const expiresIn = typeof record.expires_in === "number" ? record.expires_in : 0
    if (!accessToken || !Number.isFinite(expiresIn) || expiresIn <= 0) {
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
    const scope = typeof record.scope === "string" ? record.scope : ""
    return {
      accessToken,
      refreshToken: optionalString(record.refresh_token),
      expiresInSeconds: expiresIn,
      scopes: scope.split(" ").filter((entry) => entry.length > 0),
    }
  }

  async exchangeCode(input: {
    code: string
    verifier: string
    redirectUri: string
  }): Promise<TokenGrant> {
    const response = await this.postForm(this.tokenUrl, {
      code: input.code,
      client_id: this.clientId,
      client_secret: this.clientSecret,
      redirect_uri: input.redirectUri,
      grant_type: "authorization_code",
      code_verifier: input.verifier,
    })
    return this.readGrant(response)
  }

  async refresh(refreshToken: string): Promise<TokenGrant> {
    const response = await this.postForm(this.tokenUrl, {
      client_id: this.clientId,
      client_secret: this.clientSecret,
      refresh_token: refreshToken,
      grant_type: "refresh_token",
    })
    return this.readGrant(response)
  }

  /** Revokes at Google; the caller deletes the local token even on failure. */
  async revoke(token: string): Promise<void> {
    const response = await this.postForm(this.revokeUrl, { token })
    if (!response.ok) throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
  }
}

/**
 * The two OAuth clients of one service process (#106 slice C): the Web client
 * for the browser callback and the optional Desktop client for imported CLI
 * consents. Refresh tokens only work with the client that minted them, so the
 * stored grant's `client` picks here. A missing Desktop client is a fixed
 * `not_configured`, never a silent fallback to the Web client.
 */
export class OAuthClientSet implements OAuthRefresher {
  private readonly web: OAuthClient
  private readonly desktop: OAuthClient | null

  constructor(clients: { web: OAuthClient; desktop?: OAuthClient | null }) {
    this.web = clients.web
    this.desktop = clients.desktop ?? null
  }

  client(kind: OAuthClientKind): OAuthClient {
    const client = kind === "desktop" ? this.desktop : this.web
    if (client === null) throw new GoogleError("not_configured", GOOGLE_MESSAGES.notConfigured)
    return client
  }

  refresh(refreshToken: string, client: OAuthClientKind = "web"): Promise<TokenGrant> {
    return this.client(client).refresh(refreshToken)
  }
}
