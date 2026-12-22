import type { IncomingMessage } from "node:http"
import { PassThrough } from "node:stream"
import type { Duplex } from "node:stream"
import type { ChatBackend } from "@openchat/opencode"
import { describe, expect, it } from "vitest"
import { authSettings } from "../src/middleware"
import {
  createBrowserUpgradeHandler,
  parseBrowserStreamPath,
  selectedHandshakeHeaders,
  upstreamHandshakeHeaders,
} from "../src/browser-upgrade"
import type { BrowserConnect } from "../src/browser-upstream"
import { readUpstreamHead } from "../src/browser-upstream"
import { FixedWindowThrottle } from "../src/throttle"
import { login, makeServer } from "./helpers"

const STREAM = "/api/sessions/ses_1/browser/stream"

function upgradeRequest(
  overrides: { url?: string; headers?: Record<string, string> } = {},
): IncomingMessage {
  return {
    method: "GET",
    url: overrides.url ?? STREAM,
    headers: { host: "openchat.test", ...overrides.headers },
    socket: { remoteAddress: "127.0.0.1" },
  } as unknown as IncomingMessage
}

interface FakeSocket {
  socket: PassThrough
  output: () => string
}

function fakeSocket(): FakeSocket {
  const socket = new PassThrough()
  const chunks: Buffer[] = []
  socket.on("data", (chunk: Buffer) => chunks.push(chunk))
  return { socket, output: () => Buffer.concat(chunks).toString("latin1") }
}

interface FakeUpstream {
  calls: Array<{ url: URL; headers: Record<string, string> }>
  connect: BrowserConnect
  close: () => void
}

function fakeUpstream(
  head = "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: accept123\r\nSet-Cookie: upstream=1\r\n\r\n",
): FakeUpstream {
  const calls: FakeUpstream["calls"] = []
  const upstream = new PassThrough()
  return {
    calls,
    connect: async (input) => {
      calls.push(input)
      return { socket: upstream, head: Buffer.from(head), rest: Buffer.alloc(0) }
    },
    close: () => upstream.destroy(),
  }
}

function backendWith(
  streamTarget?: (sessionID: string) => { url: string; headers: Record<string, string> },
): ChatBackend {
  return {
    browser: streamTarget
      ? { streamTarget }
      : {},
  } as unknown as ChatBackend
}

async function settle(check: () => boolean): Promise<void> {
  for (let attempt = 0; attempt < 200; attempt += 1) {
    if (check()) return
    await new Promise((resolve) => setTimeout(resolve, 1))
  }
  throw new Error("timed out waiting for upgrade output")
}

interface Fixture {
  cookie: string
  handler: ReturnType<typeof createBrowserUpgradeHandler>
  upstream: FakeUpstream
}

async function fixture(
  options: {
    streamTarget?: ((sessionID: string) => { url: string; headers: Record<string, string> }) | null
    canAccess?: boolean
    connect?: BrowserConnect
    connectTimeoutMs?: number
  } = {},
): Promise<Fixture> {
  const server = makeServer()
  const cookie = await login(server)
  const upstream = fakeUpstream()
  const target =
    options.streamTarget === null
      ? undefined
      : (options.streamTarget ??
        (() => ({ url: "http://hans.test/api/sessions/ses_1/browser/stream", headers: {} })))
  const handler = createBrowserUpgradeHandler({
    config: server.config,
    settings: authSettings(server.config),
    accounts: server.accounts,
    loginThrottle: new FixedWindowThrottle(),
    backend: backendWith(target),
    canAccessSession: async () => options.canAccess ?? true,
    connect: options.connect ?? upstream.connect,
    connectTimeoutMs: options.connectTimeoutMs,
  })
  return { cookie, handler, upstream }
}

describe("browser stream upgrade", () => {
  it("accepts only the exact path, without a ticket in the URL", () => {
    expect(parseBrowserStreamPath(STREAM)).toEqual({ sessionID: "ses_1", pathname: STREAM })
    expect(parseBrowserStreamPath(`${STREAM}?ticket=bst_1`)).toBeNull()
    expect(parseBrowserStreamPath("/api/sessions/ses_1/browser/stream/extra")).toBeNull()
    expect(parseBrowserStreamPath("/api/sessions//browser/stream")).toBeNull()
    expect(parseBrowserStreamPath("/api/sessions/%2Fetc/browser/stream")).toBeNull()
    expect(parseBrowserStreamPath(undefined)).toBeNull()
  })

  it("forwards only the WebSocket handshake headers and injects the Hans auth", () => {
    const headers = upstreamHandshakeHeaders(
      {
        host: "openchat.test",
        upgrade: "websocket",
        connection: "Upgrade",
        "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
        "sec-websocket-version": "13",
        "sec-websocket-protocol": "chat",
        cookie: "openchat=secret",
        authorization: "Bearer client-secret",
        "x-forwarded-user": "spoofed",
      },
      { authorization: "Basic hans", "x-forwarded-user": "u_owner" },
      "hans.test",
    )
    expect(headers).toMatchObject({
      host: "hans.test",
      upgrade: "websocket",
      connection: "Upgrade",
      "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
      "sec-websocket-version": "13",
      "sec-websocket-protocol": "chat",
      authorization: "Basic hans",
      "x-forwarded-user": "u_owner",
    })
    expect(headers.cookie).toBeUndefined()
    expect(JSON.stringify(headers)).not.toContain("client-secret")
    expect(JSON.stringify(headers)).not.toContain("openchat=secret")
    expect(JSON.stringify(headers)).not.toContain("spoofed")
  })

  it("relays only the negotiation headers of a 101", () => {
    const selected = selectedHandshakeHeaders(
      "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n" +
        "Sec-WebSocket-Accept: abc\r\nSec-WebSocket-Protocol: chat\r\nSet-Cookie: x=1\r\nServer: hans\r\n\r\n",
    )
    expect(selected).toEqual({ "sec-websocket-accept": "abc", "sec-websocket-protocol": "chat" })
    expect(selectedHandshakeHeaders("HTTP/1.1 403 Forbidden\r\n\r\n")).toBeNull()
    expect(selectedHandshakeHeaders("HTTP/1.1 101 Switching Protocols\r\n\r\n")).toBeNull()
  })

  it("refuses an unauthenticated upgrade with 401 and never connects", async () => {
    const { handler, upstream } = await fixture()
    const client = fakeSocket()
    handler(upgradeRequest(), client.socket, Buffer.alloc(0))
    await settle(() => client.output().includes("401"))
    expect(client.output()).toContain("HTTP/1.1 401 Unauthorized")
    expect(client.output()).toContain("Authentication required")
    expect(upstream.calls).toHaveLength(0)
  })

  it("refuses a cross-origin upgrade before authenticating", async () => {
    const { cookie, handler, upstream } = await fixture()
    const client = fakeSocket()
    handler(
      upgradeRequest({ headers: { cookie, origin: "http://evil.test", host: "openchat.test" } }),
      client.socket,
      Buffer.alloc(0),
    )
    await settle(() => client.output().includes("403"))
    expect(client.output()).toContain("Cross-origin request rejected")
    expect(upstream.calls).toHaveLength(0)
  })

  it("refuses a query ticket and a foreign session with fixed bodies", async () => {
    const { cookie, handler } = await fixture({ canAccess: false })
    const badPath = fakeSocket()
    handler(
      upgradeRequest({ url: `${STREAM}?ticket=bst_1`, headers: { cookie } }),
      badPath.socket,
      Buffer.alloc(0),
    )
    await settle(() => badPath.output().includes("400"))
    expect(badPath.output()).toContain("Invalid browser stream path")
    expect(badPath.output()).not.toContain("bst_1")

    const foreign = fakeSocket()
    handler(upgradeRequest({ headers: { cookie } }), foreign.socket, Buffer.alloc(0))
    await settle(() => foreign.output().includes("404"))
    expect(foreign.output()).toContain("Unknown chat")
  })

  it("answers 404 when the host has no browser stream target", async () => {
    const { cookie, handler, upstream } = await fixture({ streamTarget: null })
    const client = fakeSocket()
    handler(upgradeRequest({ headers: { cookie } }), client.socket, Buffer.alloc(0))
    await settle(() => client.output().includes("404"))
    expect(client.output()).toContain("The browser is unavailable")
    expect(upstream.calls).toHaveLength(0)
  })

  it("opens the upstream in the authenticated identity and writes the 101 back", async () => {
    const { cookie, handler, upstream } = await fixture({
      streamTarget: () => ({
        url: "http://hans.test/base/api/sessions/ses_1/browser/stream",
        headers: { "x-forwarded-user": "u_owner" },
      }),
    })
    const client = fakeSocket()
    handler(
      upgradeRequest({
        headers: {
          cookie,
          origin: "http://openchat.test",
          upgrade: "websocket",
          connection: "Upgrade",
          "sec-websocket-key": "dGhlIHNhbXBsZSBub25jZQ==",
          "sec-websocket-version": "13",
        },
      }),
      client.socket,
      Buffer.alloc(0),
    )
    await settle(() => client.output().includes("101"))
    expect(client.output()).toContain("HTTP/1.1 101 Switching Protocols")
    expect(client.output()).toContain("sec-websocket-accept: accept123")
    // Upstream's cookie and server banner are not relayed.
    expect(client.output().toLowerCase()).not.toContain("set-cookie")
    expect(client.output().toLowerCase()).not.toContain("server:")
    expect(upstream.calls).toHaveLength(1)
    expect(upstream.calls[0]?.url.pathname).toBe("/base/api/sessions/ses_1/browser/stream")
    expect(upstream.calls[0]?.headers["x-forwarded-user"]).toBe("u_owner")
    expect(upstream.calls[0]?.headers.cookie).toBeUndefined()
    upstream.close()
    client.socket.destroy()
  })

  it("answers a fixed 502 when Hans rejects the handshake", async () => {
    const { cookie, handler } = await fixture({
      connect: async () => ({
        socket: new PassThrough() as Duplex,
        head: Buffer.from("HTTP/1.1 401 Unauthorized\r\nWWW-Authenticate: Basic\r\n\r\n"),
        rest: Buffer.alloc(0),
      }),
    })
    const client = fakeSocket()
    handler(upgradeRequest({ headers: { cookie } }), client.socket, Buffer.alloc(0))
    await settle(() => client.output().includes("502"))
    expect(client.output()).toContain("The browser did not answer")
    expect(client.output()).not.toContain("Unauthorized")
  })

  it("survives a client reset before authentication", async () => {
    const { handler } = await fixture()
    const client = fakeSocket()
    handler(upgradeRequest(), client.socket, Buffer.alloc(0))
    expect(() => client.socket.emit("error", new Error("ECONNRESET"))).not.toThrow()
    expect(client.socket.destroyed).toBe(true)
  })

  it("destroys the upstream socket on an oversized or failed handshake head", async () => {
    const oversized = new PassThrough()
    const reading = readUpstreamHead(oversized)
    oversized.write(Buffer.alloc(17 * 1024, "x"))
    await expect(reading).rejects.toThrow("oversized")
    expect(oversized.destroyed).toBe(true)

    const failed = new PassThrough()
    const second = readUpstreamHead(failed)
    failed.emit("error", new Error("ECONNRESET"))
    await expect(second).rejects.toThrow("ECONNRESET")
    expect(failed.destroyed).toBe(true)
  })

  it("refuses a hung upstream connect after the deadline", async () => {
    const { cookie, handler } = await fixture({
      connectTimeoutMs: 20,
      connect: ({ signal }) =>
        new Promise((_, reject) => {
          signal.addEventListener("abort", () => reject(new Error("aborted")), { once: true })
        }),
    })
    const client = fakeSocket()
    handler(upgradeRequest({ headers: { cookie } }), client.socket, Buffer.alloc(0))
    await settle(() => client.output().includes("502"))
    expect(client.output()).toContain("The browser did not answer")
  })
})
