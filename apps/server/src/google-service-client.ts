import type {
  GoogleCallbackExchange,
  GoogleConnectState,
  GoogleLoginUrl,
  GoogleOAuthClientKind,
  GoogleStatus,
} from "@openchat/contracts"
import { GOOGLE_CONNECT_STATES } from "@openchat/contracts"
import { BackendError } from "@openchat/opencode"
import type { GoogleConnectPort } from "@openchat/opencode"
import { loadGoogleServiceEnv } from "./env-google"

/**
 * BFF adapter for the internal Google service (#106): the `GoogleConnectPort`
 * over `GOOGLE_SERVICE_URL` + `GOOGLE_INTERNAL_TOKEN`. The service speaks the
 * same status/login-url/callback/disconnect contract the Hans adapter did, so
 * `apps/server/src/google.ts` stays host-agnostic.
 *
 * Only the four fixed JSON answers cross. An upstream error body is never
 * forwarded or quoted: a Google error body could repeat the callback code,
 * and the service's own messages are not needed by the browser.
 */
export const GOOGLE_SERVICE_TIMEOUT_MS = 10_000

const GOOGLE_UNAVAILABLE = "The Google service is unavailable"
const GOOGLE_REJECTED = "The Google service rejected the request"
const GOOGLE_UNSUPPORTED = "The Google service has no connect API (issue #106)"
const MAX_ACCOUNT_LENGTH = 320
const MAX_SCOPE_LENGTH = 128
const MAX_SCOPES = 32
const SCOPE_URL_PREFIX = "https://www.googleapis.com/auth/"

export interface GoogleServiceClientOptions {
  /** Base URL of the service, e.g. `http://google-service:8805`. */
  url: string
  /** Shared bearer for `/internal/google/*`. */
  token: string
  /** Injected in tests; defaults to the global fetch. */
  fetch?: typeof fetch
  /** Per-request deadline; injectable so tests need not wait 10 s. */
  timeoutMs?: number
}

function bounded(value: unknown, max: number): string | null {
  if (typeof value !== "string") return null
  const clean = value.trim()
  if (clean.length === 0) return null
  return clean.slice(0, max)
}

function connectState(value: unknown): GoogleConnectState | null {
  return typeof value === "string" &&
    (GOOGLE_CONNECT_STATES as readonly string[]).includes(value)
    ? (value as GoogleConnectState)
    : null
}

/** Picks the status fields and one known recovery hint; other fields never cross. */
export function normalizeServiceStatus(raw: unknown): GoogleStatus {
  const record =
    typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null
  const state = record ? connectState(record.state) : null
  if (!state) throw new BackendError("unavailable", "The Google service returned an invalid status")
  const rawConfiguration = record?.configuration
  const configuration =
    typeof rawConfiguration === "object" && rawConfiguration !== null
      ? (rawConfiguration as Record<string, unknown>)
      : null
  const missingClient =
    configuration?.missingClient === "web" || configuration?.missingClient === "desktop"
      ? (configuration.missingClient as GoogleOAuthClientKind)
      : null
  const scopes: string[] = []
  // Only grant-bearing states carry scopes/account (#288); `disconnected`
  // and `not_configured` answer empty even if a host sent stray fields.
  const granted = state === "connected" || state === "needs_auth"
  if (Array.isArray(record?.scopes) && granted) {
    for (const item of record.scopes) {
      const scope = bounded(item, MAX_SCOPE_LENGTH)
      if (!scope || scopes.length >= MAX_SCOPES) continue
      const short = scope.startsWith(SCOPE_URL_PREFIX) ? scope.slice(SCOPE_URL_PREFIX.length) : scope
      if (short.length > 0 && !scopes.includes(short)) scopes.push(short)
    }
  }
  return {
    state,
    account: granted ? bounded(record?.account, MAX_ACCOUNT_LENGTH) : null,
    scopes,
    ...(state === "needs_auth" && record?.recovery === "desktop_import"
      ? { recovery: "desktop_import" as const }
      : {}),
    ...(state === "not_configured" && missingClient !== null
      ? {
          configuration: { missingClient },
        }
      : {}),
  }
}

export class GoogleServiceClient implements GoogleConnectPort {
  private readonly url: string
  private readonly token: string
  private readonly fetchImpl: typeof fetch
  private readonly timeoutMs: number

  constructor(options: GoogleServiceClientOptions) {
    this.url = options.url.replace(/\/+$/, "")
    this.token = options.token
    this.fetchImpl = options.fetch ?? fetch
    this.timeoutMs = options.timeoutMs ?? GOOGLE_SERVICE_TIMEOUT_MS
  }

  private async call(method: "GET" | "POST", path: string, body?: unknown): Promise<unknown> {
    let response: Response
    try {
      response = await this.fetchImpl(`${this.url}${path}`, {
        method,
        headers: {
          authorization: `Bearer ${this.token}`,
          ...(body === undefined ? {} : { "content-type": "application/json" }),
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      throw new BackendError("unavailable", GOOGLE_UNAVAILABLE)
    }
    if (!response.ok) {
      // Read nothing from the body: only the status selects a fixed error.
      if (response.status === 400) throw new BackendError("invalid", GOOGLE_REJECTED)
      if (response.status === 404 || response.status === 501) {
        throw new BackendError("unsupported", GOOGLE_UNSUPPORTED)
      }
      throw new BackendError("unavailable", GOOGLE_UNAVAILABLE)
    }
    try {
      return (await response.json()) as unknown
    } catch {
      throw new BackendError("unavailable", GOOGLE_UNAVAILABLE)
    }
  }

  async googleStatus(): Promise<GoogleStatus> {
    return normalizeServiceStatus(await this.call("GET", "/internal/google/status"))
  }

  async googleLoginUrl(options?: { redirectUri?: string }): Promise<GoogleLoginUrl> {
    const body =
      options?.redirectUri === undefined ? {} : { redirectUri: options.redirectUri }
    const raw = await this.call("POST", "/internal/google/login-url", body)
    const url = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>).url : null
    if (typeof url !== "string" || url.length === 0 || url.length > 4096) {
      throw new BackendError("unavailable", "The Google service returned an invalid login URL")
    }
    return { url }
  }

  async exchangeGoogleCallback(input: GoogleCallbackExchange): Promise<void> {
    await this.call("POST", "/internal/google/callback", {
      code: input.code,
      state: input.state,
    })
  }

  async disconnectGoogle(): Promise<void> {
    await this.call("POST", "/internal/google/disconnect", {})
  }
}

/** Builds the client from the environment; `null` when the service is absent. */
export function createGoogleServiceFromEnv(
  source: Record<string, string | undefined> = process.env,
): GoogleServiceClient | null {
  const env = loadGoogleServiceEnv(source)
  return env === null ? null : new GoogleServiceClient({ url: env.url, token: env.token })
}
