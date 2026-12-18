import { GOOGLE_MESSAGES, GoogleError } from "../errors"
import { FixedWindowThrottle } from "../throttle"

/**
 * Minimal Google API client (#106): raw `fetch`, injected in tests, no
 * `googleapis` dependency. The connect surface uses JSON GETs (account label);
 * the Gmail/Calendar tool calls of slice B use `requestJson` for
 * GET/POST/PATCH/DELETE with a JSON body.
 *
 * Every failure is one fixed code: 401 → `needs_auth` (the grant is dead),
 * 404 → `not_found`, 400 → `invalid_request`, throttle → `throttled`,
 * everything else (403 quota/rate-limit, 429, 5xx, network, timeout,
 * malformed body) → `unavailable`. A 403 must stay `unavailable`: Google uses
 * it for quota and rate limits too, and those must never read as "reconnect".
 * Google's response text is never read into an error.
 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface GoogleApiRequest {
  method?: "GET" | "POST" | "PATCH" | "DELETE"
  /** JSON body; omitted for GET/DELETE. */
  body?: unknown
}

export interface GoogleApiClientOptions {
  fetch?: FetchLike
  timeoutMs?: number
  gmailBase?: string
  calendarBase?: string
  throttle?: FixedWindowThrottle
}

const DEFAULT_TIMEOUT_MS = 10_000
const DEFAULT_GMAIL_BASE = "https://gmail.googleapis.com"
const DEFAULT_CALENDAR_BASE = "https://www.googleapis.com"
/** Calls per 60 s; generous for one owner, bounded against a loop. */
export const GOOGLE_API_LIMIT = 60
export const GOOGLE_API_WINDOW_MS = 60_000

export class GoogleApiClient {
  private readonly fetchImpl: FetchLike
  private readonly timeoutMs: number
  private readonly gmailBase: string
  private readonly calendarBase: string
  private readonly throttle: FixedWindowThrottle

  constructor(options: GoogleApiClientOptions = {}) {
    this.fetchImpl = options.fetch ?? fetch
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS
    this.gmailBase = (options.gmailBase ?? DEFAULT_GMAIL_BASE).replace(/\/+$/, "")
    this.calendarBase = (options.calendarBase ?? DEFAULT_CALENDAR_BASE).replace(/\/+$/, "")
    this.throttle =
      options.throttle ??
      new FixedWindowThrottle({ limit: GOOGLE_API_LIMIT, windowMs: GOOGLE_API_WINDOW_MS })
  }

  /** Absolute Gmail URL for a `/gmail/v1/...` path. */
  gmailUrl(path: string): string {
    return `${this.gmailBase}${path}`
  }

  /** Absolute Calendar URL for a `/calendar/v3/...` path. */
  calendarUrl(path: string): string {
    return `${this.calendarBase}${path}`
  }

  gmailProfileUrl(): string {
    return this.gmailUrl("/gmail/v1/users/me/profile")
  }

  calendarPrimaryUrl(): string {
    return this.calendarUrl("/calendar/v3/users/me/calendarList/primary")
  }

  /** One throttled JSON request with a bearer access token. */
  async requestJson(
    url: string,
    accessToken: string,
    request: GoogleApiRequest = {},
  ): Promise<unknown> {
    const status = this.throttle.check("api")
    if (status.limited) throw new GoogleError("throttled", GOOGLE_MESSAGES.throttled)
    this.throttle.record("api")
    const headers: Record<string, string> = {
      authorization: `Bearer ${accessToken}`,
      accept: "application/json",
    }
    let body: string | undefined
    if (request.body !== undefined) {
      headers["content-type"] = "application/json"
      body = JSON.stringify(request.body)
    }
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: request.method ?? "GET",
        headers,
        body,
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
    if (response.status === 401) {
      throw new GoogleError("needs_auth", GOOGLE_MESSAGES.needsAuth)
    }
    if (response.status === 404) {
      throw new GoogleError("not_found", GOOGLE_MESSAGES.notFound)
    }
    if (response.status === 400) {
      throw new GoogleError("invalid_request", GOOGLE_MESSAGES.invalidRequest)
    }
    if (!response.ok) throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    if (response.status === 204) return null
    try {
      return (await response.json()) as unknown
    } catch {
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
  }

  /** GETs JSON with a bearer access token; never returns upstream error text. */
  getJson(url: string, accessToken: string): Promise<unknown> {
    return this.requestJson(url, accessToken)
  }
}
