import { BackendError } from "./errors"
import type { BackendErrorCode } from "./errors"
import {
  createSanitizer,
  truncateChars,
  type HansSanitizer,
  type Sanitize,
} from "./hans-sanitize"
import {
  DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  readHansSse,
} from "./hans-sse"
import { readCappedBytes, readCappedText } from "./hans-bytes"
import { currentHansUser } from "./hans-identity"

/** A Hans HTTP failure that still carries the status for per-route mapping. */
export class HansHttpError extends BackendError {
  readonly status: number
  /** Bounded, sanitized host `_tag` from the error body when it was a string. */
  readonly tag: string | undefined
  /** Whole seconds from a bounded `Retry-After`, when the host sent one. */
  readonly retryAfter: number | undefined

  constructor(
    code: BackendErrorCode,
    message: string,
    status: number,
    tag?: string,
    retryAfter?: number,
  ) {
    super(code, message)
    this.status = status
    this.tag = tag
    this.retryAfter = retryAfter
  }
}

/**
 * The one central Hans 403 policy. Hans answers 403 both for disabled
 * surfaces and for a non-admin service user, and carries no machine-readable
 * error code yet, so every call site remaps through here instead of matching
 * `status === 403` locally: `mapHans403` returns the site's mapped
 * `BackendError`, or `null` when the failure is not a Hans 403 and the
 * original error must propagate unchanged.
 */
export function isHansForbidden403(error: unknown): error is HansHttpError {
  return error instanceof HansHttpError && error.status === 403
}

export function mapHans403(
  error: unknown,
  code: BackendErrorCode,
  message: string,
): BackendError | null {
  return isHansForbidden403(error) ? new BackendError(code, message) : null
}

/**
 * Runs one automations call. Only a Hans 403 tagged `_tag:
 * "AutomationsDisabled"` becomes the shared `unsupported` error; any other
 * 403 (for example a non-admin service user) and every other failure
 * propagate unchanged instead of being mislabelled as a disabled feature.
 */
export async function callHansAutomation<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (isHansForbidden403(error) && error.tag === "AutomationsDisabled") {
      throw new BackendError("unsupported", "Hans automations are disabled")
    }
    throw error
  }
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>

export const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
export const MAX_JSON_RESPONSE_BYTES = 32 * 1024 * 1024
/** Error bodies carry one short message; anything past this is oversized. */
export const MAX_ERROR_RESPONSE_BYTES = 64 * 1024
/** Upstream error messages surface at most this many characters (post-sanitize). */
export const MAX_UPSTREAM_MESSAGE_CHARS = 300

export interface HansClientOptions {
  baseUrl: string
  username: string
  password: string
  /**
   * SSO header name (issue #99). When set, calls made inside a
   * `runWithHansUser` context carry the authenticated principal in this
   * header instead of the Basic credential. Production always runs Hans work
   * in a principal context (request routes, per-principal event hubs, the
   * per-principal boot audit); a call outside one fails closed rather than
   * authenticating as the service user.
   */
  ssoHeader?: string
  /** Total deadline for non-stream requests, including body reads. */
  requestTimeoutMs?: number
  /** Idle deadline for turn streams; resets on every chunk/frame. */
  streamIdleTimeoutMs?: number
  /** Injected transport for tests; production uses the global fetch. */
  fetchImpl?: FetchLike
}

/** Minimal base64 encoder; credentials may contain non-Latin-1 characters. */
function base64(value: string): string {
  let binary = ""
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Validates and normalizes the Hans base URL the same way the BFF validates
 * `HANS_URL`: absolute http(s), no embedded credentials, trailing slash and
 * query/fragment dropped because request paths are appended to it.
 */
export function normalizeHansBaseUrl(raw: string): string {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new BackendError("invalid", "Hans baseUrl must be an absolute http(s) URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new BackendError("invalid", "Hans baseUrl must use http or https")
  }
  if (url.username || url.password) {
    throw new BackendError("invalid", "Hans baseUrl must not embed credentials")
  }
  const path = url.pathname.replace(/\/+$/, "")
  return path.length > 0 ? `${url.origin}${path}` : url.origin
}

function timeoutError(): BackendError {
  return new BackendError("unavailable", "Hans backend timed out")
}

function isTimeoutError(error: unknown, signal?: AbortSignal): boolean {
  if (!error || typeof error !== "object") return false
  const name = (error as { name?: unknown }).name
  const reason = signal?.aborted
    ? (signal.reason as { name?: unknown } | undefined)?.name
    : undefined
  if (name === "TimeoutError" || reason === "TimeoutError") return true
  if (name !== "AbortError") return false
  const message = (error as { message?: unknown }).message
  return typeof message === "string" && /timeout|timed\s*out/i.test(message)
}

/**
 * Streaming JSON request client for Hans. The password is reduced to one
 * Basic header at construction and never appears in URLs, errors or logs.
 */
export class HansClient {
  private readonly baseUrl: string
  private readonly authorization: string
  private readonly ssoHeader?: string
  private readonly fetchImpl: FetchLike
  private readonly requestTimeoutMs: number
  readonly streamIdleTimeoutMs: number
  readonly sanitize: Sanitize
  readonly sanitizeStream: Sanitize
  readonly splitStream: HansSanitizer["splitStream"]
  readonly maxSecretLength: number

  constructor(options: HansClientOptions) {
    this.baseUrl = normalizeHansBaseUrl(options.baseUrl)
    const token = base64(`${options.username}:${options.password}`)
    this.authorization = `Basic ${token}`
    this.ssoHeader = options.ssoHeader?.trim() || undefined
    const sanitizer = createSanitizer([this.authorization, token, options.password])
    this.sanitize = sanitizer
    this.sanitizeStream = sanitizer.sanitizeStream
    this.splitStream = sanitizer.splitStream
    this.maxSecretLength = sanitizer.maxSecretLength
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS
    this.streamIdleTimeoutMs =
      options.streamIdleTimeoutMs ?? DEFAULT_STREAM_IDLE_TIMEOUT_MS
    this.fetchImpl =
      options.fetchImpl ?? ((input, init) => globalThis.fetch(input, init))
  }

  async requestJson<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    const signal = AbortSignal.timeout(this.requestTimeoutMs)
    const response = await this.send(method, path, body, "application/json", signal)
    if (response.status === 204) return undefined as T
    let text: string
    try {
      text = await readCappedText(response, MAX_JSON_RESPONSE_BYTES, "response", signal)
    } catch (error) {
      if (error instanceof BackendError) throw error
      if (isTimeoutError(error, signal)) throw timeoutError()
      throw new BackendError("unavailable", "Hans backend did not return a response body")
    }
    if (text.trim().length === 0) return undefined as T
    try {
      return JSON.parse(text) as T
    } catch {
      throw new BackendError("unavailable", "Hans backend returned invalid JSON")
    }
  }

  /** Opens an SSE response; non-2xx answers are mapped like JSON requests. */
  openStream(
    method: string,
    path: string,
    body: unknown,
    signal?: AbortSignal,
  ): Promise<Response> {
    return this.send(method, path, body, "text/event-stream", signal)
  }

  /**
   * Reads one binary response (a browser frame) with the same auth and error
   * mapping as JSON calls, capped so a hostile body cannot exhaust memory.
   */
  async requestBytes(
    method: string,
    path: string,
    accept: string,
    maxBytes: number,
  ): Promise<{ bytes: Uint8Array; contentType: string }> {
    const signal = AbortSignal.timeout(this.requestTimeoutMs)
    const response = await this.send(method, path, undefined, accept, signal)
    const contentType = response.headers.get("content-type") ?? "application/octet-stream"
    let bytes: Uint8Array
    try {
      bytes = await readCappedBytes(response, maxBytes, "response", signal)
    } catch (error) {
      if (error instanceof BackendError) throw error
      if (isTimeoutError(error, signal)) throw timeoutError()
      throw new BackendError("unavailable", "Hans backend did not return a response body")
    }
    return { bytes, contentType }
  }

  /** Absolute Hans URL for a path; only the WebSocket tunnel uses this. */
  urlFor(path: string): string {
    return `${this.baseUrl}${path}`
  }

  /**
   * Headers that authenticate a raw upgrade request: the same per-request
   * identity rule as `send`, so the tunnel can never fall back to the service
   * user when forwarding is enabled.
   */
  upgradeHeaders(): Record<string, string> {
    const forwardedUser = this.ssoHeader === undefined ? undefined : currentHansUser()
    if (this.ssoHeader !== undefined) {
      if (forwardedUser === undefined) {
        throw new BackendError("unavailable", "Hans identity missing for this call")
      }
      return { [this.ssoHeader]: forwardedUser }
    }
    return { authorization: this.authorization }
  }

  private async send(
    method: string,
    path: string,
    body: unknown,
    accept: string,
    signal?: AbortSignal,
  ): Promise<Response> {
    const headers = new Headers()
    // Per-request identity (#99): Hans trusts the forwarded-user header only
    // from the BFF's static peer address. With forwarding enabled there is no
    // service fallback: a call outside a principal context is a bug and fails
    // closed instead of authenticating as the service user.
    const forwardedUser = this.ssoHeader === undefined ? undefined : currentHansUser()
    if (this.ssoHeader !== undefined) {
      if (forwardedUser === undefined) {
        throw new BackendError("unavailable", "Hans identity missing for this call")
      }
      headers.set(this.ssoHeader, forwardedUser)
    } else {
      headers.set("authorization", this.authorization)
    }
    headers.set("accept", accept)
    if (body !== undefined) headers.set("content-type", "application/json")
    let response: Response
    try {
      response = await this.fetchImpl(`${this.baseUrl}${path}`, {
        method,
        headers,
        body: body === undefined ? undefined : JSON.stringify(body),
        ...(signal ? { signal } : {}),
      })
    } catch (error) {
      if (error instanceof BackendError) throw error
      if (isTimeoutError(error, signal)) throw timeoutError()
      throw new BackendError("unavailable", "Hans backend unreachable")
    }
    if (!response.ok) throw await this.errorFromResponse(response, signal)
    return response
  }

  private async errorFromResponse(
    response: Response,
    signal?: AbortSignal,
  ): Promise<HansHttpError> {
    let message: string | undefined
    let tag: string | undefined
    let text: string | undefined
    try {
      text = await readCappedText(
        response,
        MAX_ERROR_RESPONSE_BYTES,
        "error response",
        signal,
      )
    } catch (error) {
      if (error instanceof BackendError) throw error
      if (isTimeoutError(error, signal)) throw timeoutError()
    }
    if (text !== undefined && text.trim().length > 0) {
      try {
        const parsed = JSON.parse(text) as unknown
        if (parsed !== null && typeof parsed === "object") {
          const value = (parsed as Record<string, unknown>).message
          if (typeof value === "string" && value.trim().length > 0) {
            // Sanitize first (secret forms collapse before truncation), then
            // bound codepoints so an astral character is never split.
            message = truncateChars(this.sanitize(value), MAX_UPSTREAM_MESSAGE_CHARS)
          }
          // Only explicitly recognized per-route tags are retained; bounded like every host string.
          const rawTag = (parsed as Record<string, unknown>)._tag
          if (typeof rawTag === "string" && rawTag.trim().length > 0) {
            tag = truncateChars(this.sanitize(rawTag), 64)
          }
        }
      } catch {
        message = undefined
      }
    }
    const status = response.status
    if (status === 400) {
      return new HansHttpError(
        "invalid",
        message ?? "Hans backend rejected the request",
        status,
      )
    }
    if (status === 401 || status === 403) {
      return new HansHttpError(
        "unavailable",
        "Hans backend authentication failed",
        status,
        tag,
      )
    }
    if (status === 404) {
      return new HansHttpError("not_found", message ?? "Not found on Hans backend", status)
    }
    if (status === 409) {
      const receiptTag = tag === "ReceiptExpired" || tag === "ReceiptConflict" ? tag : undefined
      return new HansHttpError("conflict", message ?? "Hans backend conflict", status, receiptTag)
    }
    if (status === 429) {
      // Delta-seconds only; an HTTP date or a hostile value is dropped.
      const header = response.headers.get("retry-after")?.trim() ?? ""
      const retryAfter = /^\d{1,6}$/.test(header) ? Number(header) : undefined
      return new HansHttpError(
        "unavailable",
        "Hans backend rate limit exceeded; try again later",
        status,
        undefined,
        retryAfter,
      )
    }
    return new HansHttpError(
      "unavailable",
      message ?? `Hans backend request failed with status ${status}`,
      status,
    )
  }
}

export { readHansSse } from "./hans-sse"
export type { HansFrame, HansFrameHandler, HansSseOptions } from "./hans-sse"
