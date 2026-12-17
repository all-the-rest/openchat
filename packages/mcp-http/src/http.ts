import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { createHash, timingSafeEqual } from "node:crypto"

/**
 * Shared stateless MCP HTTP transport for the artifact/memory sidecars: one
 * JSON-RPC POST endpoint (`handleRpc` is injected per tool, so each package
 * keeps its own protocol surface) that Hans' `url` transport can call. No
 * session state is kept: Hans forwards an `Mcp-Session-Id` only when a server
 * issues one, and these servers never do. Reachable only on the compose
 * internal sidecar network (`compose.hans.yaml`).
 *
 * The bearer token (Hans' configured `auth`) is REQUIRED by construction:
 * `McpHttpOptions.token` is a non-null string and construction throws on an
 * undefined/empty token, so there is no tokenless mode to fail open into.
 * Entrypoints additionally refuse to start without a 32+ character token via
 * `requireMcpHttpToken` below.
 */

export const MCP_HTTP_PATH = "/mcp"
const MAX_BODY_BYTES = 4 * 1024 * 1024

export interface McpHttpOptions {
  /** Bearer token Hans must present. Required; construction fails without one. */
  token: string
}

/** One tool's pure JSON-RPC handler: a parsed message + its call fn → response. */
export type McpRpcHandler<Call> = (message: unknown, call: Call) => Promise<unknown>

/**
 * HTTP mode fails closed: the entrypoint must refuse to start without a real
 * bearer token (fail-closed token, issue #65 fix round). The message names
 * the variable and the minimum only — never a value.
 */
export function requireMcpHttpToken(value: string | undefined): string {
  const token = value?.trim() ?? ""
  if (token.length < 32) {
    throw new Error("OPENCHAT_MCP_HTTP_TOKEN must be set to at least 32 characters for HTTP mode")
  }
  return token
}

function requireToken(options: McpHttpOptions): string {
  // Runtime guard for JS callers/tests that bypass the `token: string` type.
  const token: unknown = options?.token
  if (typeof token !== "string" || token.trim().length === 0) {
    throw new Error("MCP HTTP bearer token is required")
  }
  return token
}

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  })
  response.end(payload)
}

function tokenValid(request: IncomingMessage, expected: string): boolean {
  const header = request.headers.authorization ?? ""
  const presented = header.startsWith("Bearer ") ? header.slice(7) : ""
  // Hash both sides first: comparing raw buffers would short-circuit on a
  // length mismatch and leak the expected token's length by timing.
  const a = createHash("sha256").update(presented).digest()
  const b = createHash("sha256").update(expected).digest()
  return timingSafeEqual(a, b)
}

async function readBody(request: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = []
  let total = 0
  for await (const chunk of request) {
    total += (chunk as Buffer).length
    if (total > MAX_BODY_BYTES) throw new Error("body too large")
    chunks.push(chunk as Buffer)
  }
  return Buffer.concat(chunks).toString("utf8")
}

export function createMcpHttpServer<Call>(
  call: Call,
  handleRpc: McpRpcHandler<Call>,
  options: McpHttpOptions,
): Server {
  const token = requireToken(options)
  return createServer((request, response) => {
    void (async () => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname
      if (request.method === "GET" && path === "/healthz") {
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method !== "POST" || path !== MCP_HTTP_PATH) {
        sendJson(response, 404, { error: "not found" })
        return
      }
      if (!tokenValid(request, token)) {
        sendJson(response, 401, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32001, message: "unauthorized" },
        })
        return
      }
      let parsed: unknown
      try {
        parsed = JSON.parse(await readBody(request)) as unknown
      } catch (error) {
        const tooLarge = error instanceof Error && error.message === "body too large"
        sendJson(response, tooLarge ? 413 : 400, {
          jsonrpc: "2.0",
          id: null,
          error: { code: -32700, message: "Parse error" },
        })
        return
      }
      const result = await handleRpc(parsed, call)
      if (result === null) {
        response.writeHead(202)
        response.end()
        return
      }
      sendJson(response, 200, result)
    })().catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: "internal error" })
    })
  })
}

/** Listens on all interfaces; the compose network, not the bind, is the boundary. */
export function serveMcpHttp<Call>(
  call: Call,
  handleRpc: McpRpcHandler<Call>,
  port: number,
  options: McpHttpOptions,
): Promise<Server> {
  const server = createMcpHttpServer(call, handleRpc, options)
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "0.0.0.0", () => resolve(server))
  })
}
