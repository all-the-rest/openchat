import type { IncomingMessage, ServerResponse } from "node:http"
import { Readable } from "node:stream"
import type { AuthSettings } from "./auth"
import type { AccountStore } from "./account-store"
import { bodyCapForPath } from "./body-cap"
import type { EnvConfig } from "./env"
import { MAX_BODY_BYTES } from "./limits"
import { GOOGLE_CALLBACK_PATH, INVITE_ACCEPT_PATH, LOGIN_PATH, checkAuthentication } from "./middleware"
import { serveModelFile } from "./models"
import { pumpResponseBody } from "./pump"
import { isPublicSharePath } from "./share-routes"
import { frameOrigins, serveStatic } from "./static"
import type { FixedWindowThrottle } from "./throttle"
import { TRANSCRIBE_PATH } from "./transcribe"

/**
 * Node adapter between `node:http` and the Hono app.
 *
 * Auth-before-buffer gate: every path the Hono authentication middleware
 * guards (`/api/*`, except the login route it exempts) is authenticated with
 * the same `checkAuthentication` predicate the middleware runs — same
 * settings and the same login throttle instance — before a single body byte
 * is read. Previously the adapter buffered the whole body first (up to the
 * 100 MiB chat-file ceiling) and only then reached the middleware, so an
 * unauthenticated remote client could exhaust memory with concurrent
 * chunked uploads that never declared a length. A failed gate answers with
 * the middleware's own 401/429 body and never calls the app; `/internal/*`
 * routes keep their in-handler token auth, and login plus the GET Google
 * callback stay exempt (the middleware guards both; a GET has no body to
 * protect). The streaming transcribe branch is unchanged (the middleware
 * still guards it, and no upload takes that branch).
 *
 * Buffered bodies are also concurrency-bounded, in two pools that cannot
 * starve each other: post-auth gated requests draw from the authenticated
 * pool (`BUFFERED_BODY_CONCURRENCY_LIMIT`), gate-exempt paths (login,
 * `/internal/*`, unknown/non-API) from a separate exempt pool
 * (`EXEMPT_BUFFERED_BODY_CONCURRENCY_LIMIT`), so an exempt-path flood never
 * blocks authenticated uploads. A saturated pool answers 503 without
 * iterating or buffering the body (socket drained/discarded). The slot
 * covers buffering only — released as soon as the body is read (or
 * abandoned, including on idle timeout), never held across `app.fetch`, so
 * streamed responses do not consume it. While buffering, a body that goes
 * idle for `BUFFERED_BODY_IDLE_TIMEOUT_MS` — or runs past the total
 * `BUFFERED_BODY_TOTAL_TIMEOUT_MS` deadline however steadily it trickles —
 * is abandoned with 408 instead of holding its slot indefinitely.
 */
export const BUFFERED_BODY_CONCURRENCY_LIMIT = 4
export const EXEMPT_BUFFERED_BODY_CONCURRENCY_LIMIT = 8
export const BUFFERED_BODY_IDLE_TIMEOUT_MS = 30_000
export const BUFFERED_BODY_TOTAL_TIMEOUT_MS = 300_000

export interface NodeRequestHandlerOptions {
  config: EnvConfig
  settings: AuthSettings
  /** Account store; the pre-buffer gate loads the session's account from it. */
  accounts?: AccountStore
  loginThrottle: FixedWindowThrottle
  fetch: (request: Request, env: { remoteAddress?: string }) => Promise<Response>
  /** Simultaneous authenticated-pool buffered bodies; defaults to `BUFFERED_BODY_CONCURRENCY_LIMIT`. */
  bufferedBodyConcurrency?: number
  /** Simultaneous exempt-pool buffered bodies; defaults to `EXEMPT_BUFFERED_BODY_CONCURRENCY_LIMIT`. */
  exemptBodyConcurrency?: number
  /** Idle window allowed between body chunks before a 408; defaults to `BUFFERED_BODY_IDLE_TIMEOUT_MS`. */
  bufferedBodyIdleTimeoutMs?: number
  /** Total buffering deadline before a 408; defaults to `BUFFERED_BODY_TOTAL_TIMEOUT_MS`. */
  bufferedBodyTotalTimeoutMs?: number
}

/** Tiny permit counter for one buffered-body pool. */
function createBodyPool(limit: number): { tryAcquire: () => boolean; release: () => void } {
  let active = 0
  return {
    tryAcquire: () => {
      if (active >= limit) return false
      active += 1
      return true
    },
    release: () => {
      if (active > 0) active -= 1
    },
  }
}

/**
 * Decodes a pathname the way Hono routing sees it, mirroring the installed
 * Hono helpers (`node_modules/hono/dist/utils/url.js`): `tryDecode` (:60-72)
 * retries per `%XX` run and keeps undecodable runs raw, and
 * `decodeURIWithPreservedPercent` (:83) shields `%25` first so `%2561`
 * stays the literal non-`/api` spelling `%2561`. `getPath` (:95) applies
 * both. A whole-string `decodeURI` fallback would instead skip the gate
 * whenever any malformed run appears anywhere in the path.
 */
function decodedPathname(pathname: string): string {
  if (!pathname.includes("%")) return pathname
  const decoder = (value: string): string =>
    decodeURI(value.includes("%25") ? value.replace(/%25/g, "%2525") : value)
  try {
    return decoder(pathname)
  } catch {
    return pathname.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
      try {
        return decoder(match)
      } catch {
        return match
      }
    })
  }
}

/** Whether the pre-buffer gate guards this decoded path (public credential routes + GET callback exempt). */
function isGatedApiPath(decoded: string): boolean {
  return decoded !== LOGIN_PATH && decoded !== INVITE_ACCEPT_PATH && (decoded === "/api" || decoded.startsWith("/api/"))
}

function respondJsonError(
  response: ServerResponse,
  status: number,
  code: string,
  message: string,
  extraHeaders: Record<string, string> = {},
): void {
  if (response.headersSent) {
    response.end()
    return
  }
  response.statusCode = status
  response.setHeader("content-type", "application/json")
  for (const [name, value] of Object.entries(extraHeaders)) {
    response.setHeader(name, value)
  }
  response.end(JSON.stringify({ error: { code, message } }))
}

function respondPayloadTooLarge(response: ServerResponse, maxBytes = MAX_BODY_BYTES): void {
  respondJsonError(
    response,
    413,
    "payload_too_large",
    `Request body must not exceed ${maxBytes} bytes`,
  )
}

/**
 * Writes a `Response` onto the node response: headers first, then the body
 * streamed rather than buffered. Shared by the static path and the API app so
 * both keep the same set-cookie and pumping behaviour.
 */
async function writeWebResponse(response: ServerResponse, webResponse: Response): Promise<void> {
  response.statusCode = webResponse.status
  for (const [name, value] of webResponse.headers) {
    if (name.toLowerCase() === "set-cookie") continue
    response.setHeader(name, value)
  }
  const cookies = webResponse.headers.getSetCookie()
  if (cookies.length > 0) response.setHeader("set-cookie", cookies)

  if (!webResponse.body) {
    response.end()
    return
  }

  await pumpResponseBody(webResponse.body, response)
}

export function createNodeRequestHandler(
  options: NodeRequestHandlerOptions,
): (request: IncomingMessage, response: ServerResponse) => Promise<void> {
  const { config } = options
  const concurrency = options.bufferedBodyConcurrency ?? BUFFERED_BODY_CONCURRENCY_LIMIT
  const exemptConcurrency =
    options.exemptBodyConcurrency ?? EXEMPT_BUFFERED_BODY_CONCURRENCY_LIMIT
  const idleTimeoutMs = options.bufferedBodyIdleTimeoutMs ?? BUFFERED_BODY_IDLE_TIMEOUT_MS
  const totalTimeoutMs = options.bufferedBodyTotalTimeoutMs ?? BUFFERED_BODY_TOTAL_TIMEOUT_MS
  if (!Number.isInteger(concurrency) || concurrency < 1) {
    throw new Error("bufferedBodyConcurrency needs at least one permit")
  }
  if (!Number.isInteger(exemptConcurrency) || exemptConcurrency < 1) {
    throw new Error("exemptBodyConcurrency needs at least one permit")
  }
  if (!Number.isInteger(idleTimeoutMs) || idleTimeoutMs < 1) {
    throw new Error("bufferedBodyIdleTimeoutMs needs at least one millisecond")
  }
  if (!Number.isInteger(totalTimeoutMs) || totalTimeoutMs < 1) {
    throw new Error("bufferedBodyTotalTimeoutMs needs at least one millisecond")
  }
  const authenticatedPool = createBodyPool(concurrency)
  const exemptPool = createBodyPool(exemptConcurrency)

  return async function handleRequest(request: IncomingMessage, response: ServerResponse) {
    const lifecycle = new AbortController()
    response.on("close", () => lifecycle.abort())

    const method = request.method ?? "GET"
    const hasBody = method !== "GET" && method !== "HEAD"
    const host = request.headers.host ?? `127.0.0.1:${config.PORT}`
    const url = new URL(request.url ?? "/", `http://${host}`)

    const headers = new Headers()
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined) continue
      headers.set(name, Array.isArray(value) ? value.join(", ") : value)
    }

    // Pinned model weights are answered before the SPA so a `/models/...` miss
    // is a real 404 and never serves the shell. Nothing leaves this directory.
    if (url.pathname.startsWith("/models/")) {
      const modelResponse = await serveModelFile(
        config.STT_MODEL_DIR,
        new Request(url, { method, headers }),
      )
      if (modelResponse) {
        await writeWebResponse(response, modelResponse)
        return
      }
    }

    if (config.WEB_DIST_DIR) {
      const codeOrigin = config.CODE_SURFACE_ENABLED ? config.CODE_HOST_ORIGIN : ""
      const frames = frameOrigins(config.ARTIFACT_HOST_URL, codeOrigin)
      const staticResponse = await serveStatic(
        { distDir: config.WEB_DIST_DIR, frameOrigins: frames },
        new Request(url, { method, headers }),
      )
      if (staticResponse) {
        await writeWebResponse(response, staticResponse)
        return
      }
    }

    let webRequest: Request

    if (url.pathname === TRANSCRIBE_PATH) {
      // Audio is streamed straight into Hono: the route reads incrementally and
      // aborts at DICTATION_MAX_BYTES, so a large upload is never buffered here.
      // The middleware still authenticates this path; it is not buffered, so
      // the pre-buffering gate below does not apply to it.
      const init: RequestInit & { duplex: "half" } = {
        method,
        headers,
        body: hasBody ? (Readable.toWeb(request) as ReadableStream<Uint8Array>) : undefined,
        signal: lifecycle.signal,
        duplex: "half",
      }
      webRequest = new Request(url, init)
    } else {
      // Auth-before-buffer: authenticate exactly where the middleware would,
      // before reading or buffering any body byte. The predicate runs on the
      // decoded path (Hono decodes `/%61pi/...` and guards bare `/api`), with
      // the login exemption on the decoded spelling too. Login and the GET
      // Google callback stay exempt (middleware-guarded; a GET has no body
      // to protect) and `/internal/*` keeps its in-handler token auth, so
      // none of them goes through `checkAuthentication` here.
      // One decoded value feeds the gate, the login exemption and the body
      // cap below, so encoded spellings cannot split the three decisions.
      const decodedPath = decodedPathname(url.pathname)
      const gated =
        isGatedApiPath(decodedPath) &&
        !(method === "GET" && decodedPath === GOOGLE_CALLBACK_PATH) &&
        !isPublicSharePath(method, decodedPath)
      if (gated) {
        const gateRequest = new Request(url, { method, headers })
        const result = checkAuthentication(
          gateRequest,
          options.settings,
          { config, loginThrottle: options.loginThrottle, accounts: options.accounts },
          request.socket.remoteAddress,
        )
        if (!result.authenticated) {
          // Drain without buffering, as the 413 path below does, and never
          // reach `app.fetch`: the failure was already counted by the gate.
          request.resume()
          if (result.status === 429) {
            respondJsonError(response, 429, "too_many_requests", "Too many failed login attempts", {
              "Retry-After": String(result.retryAfterSeconds),
            })
          } else {
            respondJsonError(
              response,
              401,
              result.code ?? "unauthorized",
              options.settings.mode === "header"
                ? "No account for this identity"
                : "Authentication required",
              options.settings.mode === "basic"
                ? { "WWW-Authenticate": 'Basic realm="OpenChat"' }
                : {},
            )
          }
          return
        }
      }

      // Split pools: a gated request that authenticated draws only from the
      // authenticated pool; exempt paths draw only from the exempt pool, so
      // either flood answers 503 to its own traffic and never starves the other.
      const pool = gated ? authenticatedPool : exemptPool
      if (!pool.tryAcquire()) {
        request.resume()
        respondJsonError(response, 503, "server_busy", "Too many concurrent requests", {
          "Retry-After": "1",
        })
        return
      }

      // Internal routes with large payloads (chat files, artifacts, memory and
      // documents operations) keep their own caps; everything else stays at
      // the generic JSON ceiling.
      const bodyCap = bodyCapForPath(decodedPath)
      try {
        const declared = Number(request.headers["content-length"] ?? "")
        if (Number.isFinite(declared) && declared > bodyCap) {
          request.resume()
          respondPayloadTooLarge(response, bodyCap)
          return
        }

        const chunks: Buffer[] = []
        let size = 0
        let tooLarge = false
        let timedOut = false
        const iterator = request[Symbol.asyncIterator]()
        let idleTimer: ReturnType<typeof setTimeout> | undefined
        const totalDeadline = Date.now() + totalTimeoutMs
        try {
          for (;;) {
            // One timer per chunk, bounded by both the idle window and the
            // remaining total deadline, so a steady trickle still times out.
            const remainingMs = totalDeadline - Date.now()
            if (remainingMs <= 0) {
              timedOut = true
              break
            }
            const timeout = new Promise<"timeout">((resolve) => {
              idleTimer = setTimeout(() => resolve("timeout"), Math.min(idleTimeoutMs, remainingMs))
            })
            const result = await Promise.race([iterator.next(), timeout])
            if (idleTimer !== undefined) {
              clearTimeout(idleTimer)
              idleTimer = undefined
            }
            if (result === "timeout") {
              timedOut = true
              break
            }
            if (result.done) break
            const buffer = Buffer.isBuffer(result.value)
              ? result.value
              : Buffer.from(result.value)
            size += buffer.byteLength
            if (size > bodyCap) {
              tooLarge = true
              break
            }
            chunks.push(buffer)
          }
        } finally {
          if (idleTimer !== undefined) clearTimeout(idleTimer)
        }

        if (timedOut) {
          // Answer first, then stop the iterator: destroying the request
          // stream before responding could take the 408 down with the socket.
          // Not awaited: `return()` behind a pending `next()` may never
          // settle, while `destroy()` settles the iterator on its own.
          respondJsonError(response, 408, "request_timeout", "Request body timed out")
          request.destroy?.()
          try {
            void Promise.resolve(iterator.return?.()).catch(() => {})
          } catch {
            // Already destroyed above; nothing left to stop.
          }
          return
        }
        if (tooLarge) {
          // Discard the rest without buffering it; the response is already decided.
          request.resume()
          respondPayloadTooLarge(response, bodyCap)
          return
        }

        webRequest = new Request(url, {
          method,
          headers,
          body: hasBody && chunks.length > 0 ? new Uint8Array(Buffer.concat(chunks)) : undefined,
          signal: lifecycle.signal,
        })
      } finally {
        // Completion, too-large, idle timeout and client abort all land
        // here: no slot leak, whichever pool this request drew from.
        pool.release()
      }
    }

    const webResponse = await options.fetch(webRequest, {
      remoteAddress: request.socket.remoteAddress,
    })

    await writeWebResponse(response, webResponse)
  }
}
