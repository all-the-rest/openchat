import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { createHash, timingSafeEqual } from "node:crypto"
import { verifyHansPrincipal } from "./principal"
import type { HansPrincipalOptions, McpPrincipal } from "./principal"

export * from "./principal"

/**
 * Shared stateless MCP HTTP transport for the artifact/memory/documents
 * sidecars and the Google service's Gmail/Calendar endpoints: one JSON-RPC
 * POST path per handler (`handleRpc` is injected per tool, so each package
 * keeps its own protocol surface) that Hans' `url` transport can call. No
 * session state is kept: Hans forwards an `Mcp-Session-Id` only when a server
 * issues one, and these servers never do. Reachable only on the compose
 * internal networks (`compose.hans.yaml`).
 *
 * The bearer token (Hans' configured `auth`) is REQUIRED by construction:
 * `McpHttpOptions.token` is a non-null string and construction throws on an
 * undefined/empty token, so there is no tokenless mode to fail open into.
 * Entrypoints additionally refuse to start without a 32+ character token via
 * `requireMcpHttpToken` below.
 *
 * One process may serve several MCP paths (the Google service does): build one
 * request handler per path with `createMcpRequestHandler` and route requests
 * by pathname. Each handler keeps its own token, so a bearer for one path is
 * never accepted on another.
 */

export const MCP_HTTP_PATH = "/mcp"
const MAX_BODY_BYTES = 4 * 1024 * 1024

export interface McpHttpOptions {
  /** Bearer token Hans must present. Required; construction fails without one. */
  token: string
  /**
   * Exact POST path this handler answers, e.g. `/gmail/mcp`. Defaults to
   * `MCP_HTTP_PATH` (`/mcp`), which keeps every existing sidecar unchanged.
   * Must be an absolute path without a query, fragment or trailing slash.
   */
  path?: string
  /**
   * Hans' signed per-call principal (#97). Set from HANS_MCP_PRINCIPAL_SECRET +
   * HANS_MCP_SERVER_NAME: every tools/call must then carry a valid assertion
   * and the verified principal is handed to the RPC handler. Absent keeps the
   * legacy behaviour for stdio and single-user deployments.
   */
  principal?: HansPrincipalOptions
}

/**
 * One tool's pure JSON-RPC handler: a parsed message, its call fn and, when
 * the transport verified Hans' assertion, the end-user principal.
 */
export type McpRpcHandler<Call> = (
  message: unknown,
  call: Call,
  principal?: McpPrincipal,
) => Promise<unknown>

/** Node request listener for one MCP path (plus `/healthz`). */
export type McpRequestHandler = (request: IncomingMessage, response: ServerResponse) => void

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

/**
 * The exact MCP POST path. The default keeps today's `/mcp`; a custom path is
 * validated (absolute, no query/fragment/whitespace, no trailing slash) so a
 * typo fails at construction instead of silently answering 404 forever.
 */
export function mcpHttpPath(value: string | undefined): string {
  if (value === undefined) return MCP_HTTP_PATH
  const path = value.trim()
  // Dot or empty segments would be normalized away by the URL parser and the
  // handler would never match its own configured path.
  const segments = path.startsWith("/") ? path.slice(1).split("/") : []
  const badSegment = segments.some(
    (segment) => segment === "" || segment === "." || segment === "..",
  )
  if (!path.startsWith("/") || path === "/" || badSegment || /[\s?#]/.test(path)) {
    throw new Error('MCP HTTP path must be an absolute path like "/mcp"')
  }
  return path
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

function rpcRecord(message: unknown): Record<string, unknown> | undefined {
  return typeof message === "object" && message !== null && !Array.isArray(message)
    ? (message as Record<string, unknown>)
    : undefined
}

function isToolsCall(message: unknown): boolean {
  return rpcRecord(message)?.method === "tools/call"
}

/** The tool name of a tools/call; empty when the request is malformed. */
function toolName(message: unknown): string {
  const params = rpcRecord(rpcRecord(message)?.params)
  return typeof params?.name === "string" ? params.name : ""
}

/** Echo the JSON-RPC id (never a non-scalar) so the client can match the error. */
function messageId(message: unknown): string | number | null {
  const id = rpcRecord(message)?.id
  return typeof id === "string" || typeof id === "number" ? id : null
}

/**
 * One request listener for one MCP path: `/healthz`, bearer check, bounded
 * JSON body, `handleRpc`, `202` for notifications. Unknown paths answer 404
 * without touching the body.
 */
export function createMcpRequestHandler<Call>(
  call: Call,
  handleRpc: McpRpcHandler<Call>,
  options: McpHttpOptions,
): McpRequestHandler {
  const token = requireToken(options)
  const mcpPath = mcpHttpPath(options.path)
  return (request, response) => {
    void (async () => {
      const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname
      if (request.method === "GET" && path === "/healthz") {
        sendJson(response, 200, { ok: true })
        return
      }
      if (request.method !== "POST" || path !== mcpPath) {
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
      // tools/call is the only data-bearing method: Hans signs it per call.
      // Without a configured verifier the legacy path stays unchanged; with
      // one, a missing, stale or forged assertion is a JSON-RPC error and the
      // handler is never reached.
      let principal: McpPrincipal | undefined
      if (options.principal !== undefined && isToolsCall(parsed)) {
        const verified = verifyHansPrincipal(options.principal, {
          tool: toolName(parsed),
          header: (name) => {
            const value = request.headers[name]
            return Array.isArray(value) ? value[0] : value
          },
        })
        if (!verified.ok) {
          sendJson(response, 200, {
            jsonrpc: "2.0",
            id: messageId(parsed),
            error: { code: -32001, message: "unauthorized principal" },
          })
          return
        }
        principal = verified.principal
      }
      const result = await handleRpc(parsed, call, principal)
      if (result === null) {
        response.writeHead(202)
        response.end()
        return
      }
      sendJson(response, 200, result)
    })().catch(() => {
      if (!response.headersSent) sendJson(response, 500, { error: "internal error" })
    })
  }
}

export function createMcpHttpServer<Call>(
  call: Call,
  handleRpc: McpRpcHandler<Call>,
  options: McpHttpOptions,
): Server {
  return createServer(createMcpRequestHandler(call, handleRpc, options))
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
