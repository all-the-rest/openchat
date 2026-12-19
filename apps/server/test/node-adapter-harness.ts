import { EventEmitter } from "node:events"
import type { IncomingMessage, ServerResponse } from "node:http"
import { rm } from "node:fs/promises"
import { Readable } from "node:stream"
import { expect, vi } from "vitest"
import { FakeBackend } from "@openchat/opencode"
import { createApp } from "../src/app"
import type { EnvConfig } from "../src/env"
import { authSettings } from "../src/middleware"
import { createNodeRequestHandler } from "../src/node-adapter"
import { FixedWindowThrottle } from "../src/throttle"
import { makeConfig, testAccountStore } from "./helpers"

/**
 * Fake node request: a real `Readable` the test pushes into by hand, so a
 * "slow body" is a stream that simply never finishes. `iterations` counts
 * entries into the async iterator — the adapter's buffering loop is the only
 * place that iterates, so zero proves the body was never read for buffering.
 */
export class FakeRequest extends Readable {
  readonly method: string
  readonly url: string
  readonly headers: Record<string, string>
  readonly socket = { remoteAddress: "127.0.0.1" }
  iterations = 0
  constructor(options: { method: string; url: string; headers?: Record<string, string> }) {
    super()
    this.method = options.method
    this.url = options.url
    this.headers = { host: "127.0.0.1:8787", ...options.headers }
  }
  _read(): void {}
  override [Symbol.asyncIterator]() {
    this.iterations += 1
    return super[Symbol.asyncIterator]()
  }
  pushChunk(chunk: string | Buffer): void {
    this.push(typeof chunk === "string" ? Buffer.from(chunk) : chunk)
  }
  finish(): void {
    this.push(null)
  }
}

export class FakeResponse extends EventEmitter {
  statusCode = 200
  headersSent = false
  destroyed = false
  writableEnded = false
  readonly headerMap = new Map<string, string>()
  private readonly bodyChunks: Buffer[] = []
  setHeader(name: string, value: string | string[]): void {
    this.headerMap.set(name.toLowerCase(), Array.isArray(value) ? value.join(", ") : value)
  }
  write(chunk: Buffer | string): boolean {
    this.bodyChunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk))
    return true
  }
  end(data?: Buffer | string): void {
    if (data !== undefined) this.write(data)
    this.headersSent = true
    this.writableEnded = true
  }
  bodyText(): string {
    return Buffer.concat(this.bodyChunks).toString("utf8")
  }
  json(): unknown {
    return JSON.parse(this.bodyText()) as unknown
  }
}

export const asRequest = (r: FakeRequest): IncomingMessage => r as unknown as IncomingMessage
export const asResponse = (r: FakeResponse): ServerResponse => r as unknown as ServerResponse
export const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

export function withTimeout<T>(promise: Promise<T>, ms = 1000): Promise<T> {
  const deadline = new Promise<T>((_resolve, reject) => {
    setTimeout(() => reject(new Error("handler did not settle")), ms)
  })
  return Promise.race([promise, deadline])
}

/** Temp workspaces created by adapter tests; each test file registers cleanup. */
export const dirs: string[] = []

export async function cleanupDirs(): Promise<void> {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
}

export interface Harness {
  config: EnvConfig
  app: ReturnType<typeof createApp>
  handler: ReturnType<typeof createNodeRequestHandler>
  fetchSpy: ReturnType<typeof vi.fn>
}

export function makeHarness(
  options: {
    env?: Record<string, string | undefined>
    throttle?: FixedWindowThrottle
    fetchImpl?: (request: Request) => Promise<Response> | Response
    bufferedBodyConcurrency?: number
    exemptBodyConcurrency?: number
    bufferedBodyIdleTimeoutMs?: number
    bufferedBodyTotalTimeoutMs?: number
  } = {},
): Harness {
  const config = makeConfig(options.env)
  const settings = authSettings(config)
  const loginThrottle = options.throttle ?? new FixedWindowThrottle()
  const accounts = testAccountStore({
    email: config.OPENCHAT_ADMIN_EMAIL,
    passwordHash: config.OPENCHAT_PASSWORD_HASH || undefined,
  })
  const backend = new FakeBackend({
    delayMs: 0,
    workspace: config.WORKSPACE_DIR,
    // Chat-file routes prove session ownership (#94); the harness uploads to
    // this pinned id, so the fake must know the chat.
    seedSessionIDs: [UPLOAD_SESSION_ID],
  })
  const app = createApp({ config, backend, authSettings: settings, loginThrottle, accountStore: accounts })
  const fetchSpy = vi.fn(
    async (request: Request, env: { remoteAddress?: string }): Promise<Response> => {
      if (options.fetchImpl) return options.fetchImpl(request)
      return app.fetch(request, env)
    },
  )
  const handler = createNodeRequestHandler({
    config,
    settings,
    accounts,
    loginThrottle,
    fetch: fetchSpy,
    bufferedBodyConcurrency: options.bufferedBodyConcurrency,
    exemptBodyConcurrency: options.exemptBodyConcurrency,
    bufferedBodyIdleTimeoutMs: options.bufferedBodyIdleTimeoutMs,
    bufferedBodyTotalTimeoutMs: options.bufferedBodyTotalTimeoutMs,
  })
  return { config, app, handler, fetchSpy }
}

export async function loginCookie(app: Harness["app"]): Promise<string> {
  const response = await app.request("/api/auth/login", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ user: "owner@localhost", password: "secret-password" }),
  })
  expect(response.status).toBe(200)
  return (response.headers.get("set-cookie") ?? "").split(";")[0] ?? ""
}

/** Runs one request through the adapter and returns the captured response. */
export async function run(harness: Harness, request: FakeRequest): Promise<FakeResponse> {
  const response = new FakeResponse()
  await withTimeout(harness.handler(asRequest(request), asResponse(response)))
  return response
}

export const UPLOAD_SESSION_ID = "ses_adapter"
export const UPLOAD_PATH = `/api/sessions/${UPLOAD_SESSION_ID}/files?name=hello.txt`

export function uploadRequest(headers: Record<string, string> = {}): FakeRequest {
  return new FakeRequest({
    method: "POST",
    url: UPLOAD_PATH,
    headers: { "content-type": "application/octet-stream", ...headers },
  })
}
