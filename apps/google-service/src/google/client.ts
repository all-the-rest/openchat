import { GOOGLE_MESSAGES, GoogleError } from "../errors"
import { FixedWindowThrottle } from "../throttle"

/**
 * Minimal Google API client (#106): raw `fetch`, injected in tests, no
 * `googleapis` dependency. Only JSON GETs are needed for the connect surface
 * (account label); the mail/calendar tool calls of slice B extend this.
 *
 * Every failure is one fixed code: 401 → `needs_auth` (the grant is dead),
 * throttle → `throttled`, everything else (403 quota/rate-limit, 429, 5xx,
 * network, timeout, malformed body) → `unavailable`. A 403 must stay
 * `unavailable`: Google uses it for quota and rate limits too, and those must
 * never read as "reconnect". Google's response text is never read into an
 * error.
 */
export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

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
/** Read-only calls per 60 s; generous for one owner, bounded against a loop. */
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

  gmailProfileUrl(): string {
    return `${this.gmailBase}/gmail/v1/users/me/profile`
  }

  calendarPrimaryUrl(): string {
    return `${this.calendarBase}/calendar/v3/users/me/calendarList/primary`
  }

  /** GETs JSON with a bearer access token; never returns upstream error text. */
  async getJson(url: string, accessToken: string): Promise<unknown> {
    const status = this.throttle.check("api")
    if (status.limited) throw new GoogleError("throttled", GOOGLE_MESSAGES.throttled)
    this.throttle.record("api")
    let response: Response
    try {
      response = await this.fetchImpl(url, {
        method: "GET",
        headers: { authorization: `Bearer ${accessToken}`, accept: "application/json" },
        signal: AbortSignal.timeout(this.timeoutMs),
      })
    } catch {
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
    if (response.status === 401) {
      throw new GoogleError("needs_auth", GOOGLE_MESSAGES.needsAuth)
    }
    if (!response.ok) throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    try {
      return (await response.json()) as unknown
    } catch {
      throw new GoogleError("unavailable", GOOGLE_MESSAGES.unavailable)
    }
  }
}
