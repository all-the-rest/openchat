import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomBytes } from "node:crypto"
import { FixedWindowThrottle } from "../src/throttle"
import { StateStore } from "../src/auth/state-store"
import { TokenStore } from "../src/auth/token-store"
import { OAuthClient, OAuthClientSet } from "../src/auth/oauth"
import { GoogleApiClient } from "../src/google/client"
import { createGoogleApi } from "../src/http-api"
import { ImportTokenStore } from "../src/import/import-token"
import type { InternalGoogleDeps } from "../src/internal/routes"
import type { Auditor } from "../src/audit"

/** Shared fixture for the internal-API tests: real stores, stub Google fetch. */
export const INTERNAL_TOKEN = "internal-token-0123456789abcdef0123456789"
export const CLIENT_ID = "test-client-id"
export const DESKTOP_CLIENT_ID = "test-desktop-client-id"
export const ALLOWED_ORIGIN = "https://chat.example.com"
export const REDIRECT_URI = `${ALLOWED_ORIGIN}/api/auth/google/callback`
export const TOKEN_URL = "https://oauth.test/token"
export const REVOKE_URL = "https://oauth.test/revoke"
export const AUTH_URL = "https://accounts.test/o/oauth2/v2/auth"

export interface FetchCall {
  url: string
  init: RequestInit | undefined
}

export interface Harness {
  app: ReturnType<typeof createGoogleApi>
  deps: InternalGoogleDeps
  store: TokenStore
  state: StateStore
  importTokens: ImportTokenStore
  tokenCalls: FetchCall[]
  apiCalls: FetchCall[]
  audit: string[]
  now: () => number
  advance: (ms: number) => void
  cleanup: () => void
}

export interface HarnessOptions {
  tokenResponder?: (call: FetchCall) => Response | Promise<Response>
  apiResponder?: (call: FetchCall) => Response | Promise<Response>
  storeSeed?: Parameters<TokenStore["save"]>[0]
  /** Defaults true (the documented setup); false drives `not_configured`. */
  configured?: boolean
  /** Defaults true; false models the optional Desktop client being absent. */
  desktopConfigured?: boolean
}

export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

export async function makeHarness(options: HarnessOptions = {}): Promise<Harness> {
  const dir = mkdtempSync(join(tmpdir(), "google-service-"))
  let clock = 1_700_000_000_000
  const now = () => clock
  const advance = (ms: number) => {
    clock += ms
  }
  const key = randomBytes(32)
  const store = new TokenStore({ file: join(dir, "data", "tokens.json"), key, now })
  if (options.storeSeed) await store.save(options.storeSeed)
  const state = new StateStore({ now, ttlMs: 10 * 60_000 })
  const tokenCalls: FetchCall[] = []
  const apiCalls: FetchCall[] = []
  const tokenResponder =
    options.tokenResponder ??
    (() => jsonResponse({ access_token: "access-1", expires_in: 3600, scope: "gmail.modify" }))
  const apiResponder =
    options.apiResponder ??
    ((call: FetchCall) =>
      jsonResponse(
        call.url.includes("/gmail/")
          ? { emailAddress: "owner@example.com" }
          : { id: "owner@example.com" },
      ))
  const oauth = new OAuthClient({
    clientId: CLIENT_ID,
    clientSecret: "test-client-secret",
    fetch: async (url, init) => {
      const call = { url: String(url), init }
      tokenCalls.push(call)
      return tokenResponder(call)
    },
    authUrl: AUTH_URL,
    tokenUrl: TOKEN_URL,
    revokeUrl: REVOKE_URL,
    timeoutMs: 1_000,
  })
  const desktopOAuth = new OAuthClient({
    clientId: DESKTOP_CLIENT_ID,
    clientSecret: "test-desktop-client-secret",
    fetch: async (url, init) => {
      const call = { url: String(url), init }
      tokenCalls.push(call)
      return tokenResponder(call)
    },
    tokenUrl: TOKEN_URL,
    revokeUrl: REVOKE_URL,
    timeoutMs: 1_000,
  })
  const importTokens = new ImportTokenStore({ file: join(dir, "data", "import-token.json"), now })
  const apiClient = new GoogleApiClient({
    fetch: async (url, init) => {
      const call = { url: String(url), init }
      apiCalls.push(call)
      return apiResponder(call)
    },
    gmailBase: "https://gmail.test",
    calendarBase: "https://calendar.test",
  })
  const audit: string[] = []
  const auditor: Auditor = (area, result) => audit.push(`${area} ${result}`)
  const deps: InternalGoogleDeps = {
    internalToken: INTERNAL_TOKEN,
    clientId: CLIENT_ID,
    configured: options.configured ?? true,
    desktopConfigured: options.desktopConfigured ?? true,
    desktopClientId: options.desktopConfigured === false ? null : DESKTOP_CLIENT_ID,
    allowedOrigins: [ALLOWED_ORIGIN],
    store,
    state,
    oauth,
    import: {
      tokens: importTokens,
      oauth: new OAuthClientSet({
        web: oauth,
        desktop: options.desktopConfigured === false ? null : desktopOAuth,
      }),
    },
    apiClient,
    audit: auditor,
    loginThrottle: new FixedWindowThrottle({ limit: 10, windowMs: 60_000, now }),
    callbackThrottle: new FixedWindowThrottle({ limit: 20, windowMs: 60_000, now }),
    now,
    authUrl: AUTH_URL,
  }
  return {
    app: createGoogleApi(deps),
    deps,
    store,
    state,
    importTokens,
    tokenCalls,
    apiCalls,
    audit,
    now,
    advance,
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  }
}

export function internalRequest(
  path: string,
  init: RequestInit = {},
  token: string | null = INTERNAL_TOKEN,
): Request {
  const headers = new Headers(init.headers)
  if (token !== null) headers.set("authorization", `Bearer ${token}`)
  if (init.body !== undefined) headers.set("content-type", "application/json")
  return new Request(`http://service.test${path}`, { ...init, headers })
}
