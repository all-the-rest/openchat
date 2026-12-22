/**
 * WebSocket upgrade proxy for the owner browser live stream (openchat#221).
 *
 * The upgrade path authenticates the OpenChat cookie/basic identity exactly
 * like `/api`, resolves the Hans target in that principal's context, opens one
 * raw upstream connection and pipes bytes both ways. The BFF forwards the
 * handshake only; the single-use ticket stays in the first WebSocket message.
 */
import type { IncomingHttpHeaders, IncomingMessage, Server } from "node:http"
import type { Duplex } from "node:stream"
import { runWithHansUser } from "@openchat/opencode"
import type { ChatBackend } from "@openchat/opencode"
import type { AccountStore } from "./account-store"
import type { AuthSettings } from "./auth"
import type { BrowserConnect, BrowserUpstream } from "./browser-upstream"
import { rawConnect } from "./browser-upstream"
import type { EnvConfig } from "./env"
import { checkAuthentication } from "./middleware"
import type { FixedWindowThrottle } from "./throttle"

/** Exact upgrade path; the ticket is not accepted in the URL or a query. */
const STREAM_PATH = /^\/api\/sessions\/([^/]+)\/browser\/stream$/
const MAX_ID = 200
const MAX_FORWARDED_HEADER = 4096
/** Bound on the upstream TCP/TLS connect plus handshake head read. */
const UPSTREAM_CONNECT_TIMEOUT_MS = 10_000

/** Handshake headers a WebSocket client sends that the upstream needs. */
const FORWARDED_HEADERS = [
  "upgrade", "connection", "sec-websocket-key",
  "sec-websocket-version", "sec-websocket-extensions", "sec-websocket-protocol",
] as const

/** Response headers of a 101 that may be relayed back to the client. */
const SELECTED_HEADERS = new Set([
  "sec-websocket-accept",
  "sec-websocket-protocol",
  "sec-websocket-extensions",
])

const STATUS_TEXT: Record<number, string> = {
  400: "Bad Request", 401: "Unauthorized", 403: "Forbidden",
  404: "Not Found", 429: "Too Many Requests", 502: "Bad Gateway",
}

export interface BrowserStreamPath {
  sessionID: string
  pathname: string
}

/**
 * Validates the upgrade URL: exact path, one bounded session segment, no query
 * or fragment. A ticket in the URL is refused here, not silently ignored.
 */
export function parseBrowserStreamPath(raw: string | undefined): BrowserStreamPath | null {
  if (!raw) return null
  let url: URL
  try {
    url = new URL(raw, "http://bff.invalid")
  } catch {
    return null
  }
  if (url.search.length > 0 || url.hash.length > 0) return null
  const match = STREAM_PATH.exec(url.pathname)
  if (!match) return null
  let sessionID: string
  try {
    sessionID = decodeURIComponent(match[1] ?? "")
  } catch {
    return null
  }
  if (
    sessionID.length === 0 ||
    sessionID.length > MAX_ID ||
    sessionID.includes("/") ||
    sessionID.includes("\\")
  ) {
    return null
  }
  return { sessionID, pathname: url.pathname }
}

function header(request: IncomingMessage, name: string): string | undefined {
  const value = request.headers[name]
  if (Array.isArray(value)) return value[0]
  return typeof value === "string" ? value : undefined
}

/**
 * Same rule as the API's request guard: an `Origin` must name this host and a
 * `Sec-Fetch-Site` must be same-origin/none. WebSocket upgrades are
 * cookie-authenticated GETs, so this is the CSRF check for the tunnel.
 */
export function crossOrigin(request: IncomingMessage, host: string): boolean {
  const origin = header(request, "origin")
  if (origin !== undefined) {
    try {
      if (new URL(origin).host.toLowerCase() !== host.toLowerCase()) return true
    } catch {
      return true
    }
  }
  const site = header(request, "sec-fetch-site")?.trim().toLowerCase()
  if (site !== undefined && site !== "same-origin" && site !== "none") return true
  return false
}

/** Strips CR/LF and bounds one header value before it reaches the upstream. */
function clean(value: string): string | undefined {
  const trimmed = value.replace(/[\r\n]/g, "").trim()
  return trimmed.length > 0 && trimmed.length <= MAX_FORWARDED_HEADER ? trimmed : undefined
}

/**
 * The upstream handshake: the client's WebSocket headers only, plus the Hans
 * authentication headers computed by the backend. The client's cookies and
 * authorization never travel to Hans.
 */
export function upstreamHandshakeHeaders(
  client: IncomingHttpHeaders,
  auth: Record<string, string>,
  host: string,
): Record<string, string> {
  const out: Record<string, string> = { host, upgrade: "websocket", connection: "Upgrade" }
  for (const name of FORWARDED_HEADERS) {
    const raw = client[name]
    const value = Array.isArray(raw) ? raw.join(", ") : raw
    if (typeof value !== "string") continue
    const bounded = clean(value)
    if (bounded !== undefined) out[name] = bounded
  }
  for (const [name, value] of Object.entries(auth)) {
    const key = name.toLowerCase()
    if (!/^[a-z0-9-]+$/.test(key)) continue
    // Never relay a cookie, and never let auth override the handshake itself.
    if (key === "cookie" || key === "host" || key === "upgrade" || key === "connection") continue
    const bounded = clean(value)
    if (bounded !== undefined) out[key] = bounded
  }
  return out
}

/**
 * Reads a 101 response head and returns only the relayable negotiation
 * headers. Anything else (status, cookies, server banners) is dropped.
 */
export function selectedHandshakeHeaders(head: string): Record<string, string> | null {
  const lines = head.split("\r\n")
  if (!/^HTTP\/1\.[01] 101\b/.test(lines[0] ?? "")) return null
  const selected: Record<string, string> = {}
  for (const line of lines.slice(1)) {
    const colon = line.indexOf(":")
    if (colon <= 0) continue
    const name = line.slice(0, colon).trim().toLowerCase()
    const value = line.slice(colon + 1).trim()
    if (SELECTED_HEADERS.has(name) && value.length > 0) selected[name] = value
  }
  return typeof selected["sec-websocket-accept"] === "string" ? selected : null
}

function refuse(
  socket: Duplex,
  status: number,
  code: string,
  message: string,
  extra: Record<string, string> = {},
): void {
  if (socket.destroyed) return
  const body = JSON.stringify({ error: { code, message } })
  const lines = [
    `HTTP/1.1 ${status} ${STATUS_TEXT[status] ?? "Error"}`,
    "content-type: application/json",
    `content-length: ${Buffer.byteLength(body)}`,
    "cache-control: no-store",
    "connection: close",
    ...Object.entries(extra).map(([name, value]) => `${name}: ${value}`),
  ]
  socket.end(`${lines.join("\r\n")}\r\n\r\n${body}`)
}

function bridge(client: Duplex, upstream: Duplex): void {
  client.pipe(upstream)
  upstream.pipe(client)
  const closeBoth = () => {
    client.destroy()
    upstream.destroy()
  }
  client.on("error", closeBoth)
  upstream.on("error", closeBoth)
  client.on("close", () => upstream.destroy())
  upstream.on("close", () => client.destroy())
}

export interface BrowserUpgradeOptions {
  config: EnvConfig
  settings: AuthSettings
  accounts?: AccountStore
  loginThrottle: FixedWindowThrottle
  backend: ChatBackend
  /** Proves the principal owns the chat; Hans repeats the check anyway. */
  canAccessSession?: (user: string, sessionID: string) => Promise<boolean>
  /** Injected transport for unit tests; defaults to a raw TCP/TLS connection. */
  connect?: BrowserConnect
  /** Connect + handshake deadline; tests shorten it. Default 10 s. */
  connectTimeoutMs?: number
}

interface UpgradeTarget {
  url: string
  headers: Record<string, string>
}

/** One upgrade handler; the server attaches it with `attachBrowserUpgrade`. */
export function createBrowserUpgradeHandler(
  options: BrowserUpgradeOptions,
): (request: IncomingMessage, socket: Duplex, head: Buffer) => void {
  const connect = options.connect ?? rawConnect

  const handle = async (request: IncomingMessage, socket: Duplex, head: Buffer): Promise<void> => {
    const parsed = parseBrowserStreamPath(request.url)
    if (!parsed) {
      refuse(socket, 400, "invalid_request", "Invalid browser stream path")
      return
    }
    const host = header(request, "host")?.trim() ?? ""
    if (crossOrigin(request, host)) {
      refuse(socket, 403, "cross_origin", "Cross-origin request rejected")
      return
    }
    const url = new URL(request.url ?? "/", `http://${host || "localhost"}`)
    const requestHeaders = new Headers()
    for (const [name, value] of Object.entries(request.headers)) {
      if (value === undefined) continue
      requestHeaders.set(name, Array.isArray(value) ? value.join(", ") : value)
    }
    const auth = checkAuthentication(
      new Request(url, { method: "GET", headers: requestHeaders }),
      options.settings,
      {
        config: options.config,
        loginThrottle: options.loginThrottle,
        accounts: options.accounts,
      },
      request.socket.remoteAddress,
    )
    if (!auth.authenticated) {
      if (auth.status === 429) {
        refuse(socket, 429, "too_many_requests", "Too many failed login attempts", {
          "retry-after": String(auth.retryAfterSeconds),
        })
        return
      }
      refuse(
        socket,
        401,
        auth.code ?? "unauthorized",
        options.settings.mode === "header"
          ? "No account for this identity"
          : "Authentication required",
        options.settings.mode === "basic" ? { "www-authenticate": 'Basic realm="OpenChat"' } : {},
      )
      return
    }
    const user = auth.user

    const resolved = await runWithHansUser(user, async (): Promise<UpgradeTarget | string> => {
      if (options.canAccessSession && !(await options.canAccessSession(user, parsed.sessionID))) {
        return "session_unknown"
      }
      const browser = options.backend.browser
      if (!browser?.streamTarget) return "browser_unavailable"
      try {
        return browser.streamTarget(parsed.sessionID)
      } catch {
        return "browser_unavailable"
      }
    }).catch(() => "browser_unavailable")
    if (typeof resolved === "string") {
      if (resolved === "session_unknown") {
        refuse(socket, 404, "session_unknown", "Unknown chat")
      } else {
        refuse(socket, 404, "browser_unavailable", "The browser is unavailable")
      }
      return
    }

    let target: URL
    try {
      target = new URL(resolved.url)
    } catch {
      refuse(socket, 502, "browser_unavailable", "The browser did not answer")
      return
    }
    if (
      (target.protocol !== "http:" && target.protocol !== "https:") ||
      target.username.length > 0 ||
      target.password.length > 0
    ) {
      refuse(socket, 502, "browser_unavailable", "The browser did not answer")
      return
    }

    const headers = upstreamHandshakeHeaders(request.headers, resolved.headers, target.host)
    // A hung Hans must not pin this upgrade socket forever: the deadline
    // aborts the connect and the raw transport destroys its socket.
    const controller = new AbortController()
    const timer = setTimeout(
      () => controller.abort(),
      options.connectTimeoutMs ?? UPSTREAM_CONNECT_TIMEOUT_MS,
    )
    let upstream: BrowserUpstream
    try {
      upstream = await connect({ url: target, headers, signal: controller.signal })
    } catch {
      refuse(socket, 502, "browser_unavailable", "The browser did not answer")
      return
    } finally {
      clearTimeout(timer)
    }
    const selected = selectedHandshakeHeaders(upstream.head.toString("latin1"))
    if (!selected) {
      upstream.socket.destroy()
      refuse(socket, 502, "browser_unavailable", "The browser did not answer")
      return
    }
    const lines = ["HTTP/1.1 101 Switching Protocols", "Upgrade: websocket", "Connection: Upgrade"]
    for (const [name, value] of Object.entries(selected)) lines.push(`${name}: ${value}`)
    socket.write(`${lines.join("\r\n")}\r\n\r\n`)
    // Bytes the upstream sent right after 101, then any client bytes that
    // arrived with the upgrade request (normally none: the ticket waits).
    if (upstream.rest.length > 0) socket.write(upstream.rest)
    if (head.length > 0) upstream.socket.write(head)
    bridge(socket, upstream.socket)
  }

  return (request, socket, head) => {
    // Attached before anything can fail: a client that resets right after the
    // upgrade (no auth needed) must not raise an uncaught socket error.
    socket.on("error", () => socket.destroy())
    void handle(request, socket, head).catch(() => {
      refuse(socket, 502, "browser_unavailable", "The browser did not answer")
    })
  }
}

/** Wires the upgrade handler onto the server that serves the API. */
export function attachBrowserUpgrade(server: Server, options: BrowserUpgradeOptions): void {
  server.on("upgrade", createBrowserUpgradeHandler(options))
}
