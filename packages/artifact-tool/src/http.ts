import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http"
import { timingSafeEqual } from "node:crypto"
import { handleRpc, type ToolHandler } from "./mcp"

/**
 * HTTP transport for the artifact MCP tool (issue #65): the same pure
 * `handleRpc` the stdio entry uses, behind one stateless JSON-RPC POST
 * endpoint Hans' `url` transport can call. No session state is kept: Hans
 * forwards an `Mcp-Session-Id` only when a server issues one, and this
 * server never does. Reachable only on the compose `backend` network. The
 * bearer token (Hans' configured `auth`) is REQUIRED in HTTP mode: the
 * entrypoint refuses to start without one via `requireMcpHttpToken` below.
 * The library check itself fails open when no token is passed, so direct
 * callers must pass a token obtained through that guard.
 */

export const MCP_HTTP_PATH = "/mcp"
const MAX_BODY_BYTES = 4 * 1024 * 1024

export interface McpHttpOptions {
  /** Bearer token Hans must present; unset means network isolation only. */
  token?: string
}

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

function sendJson(response: ServerResponse, status: number, body: unknown): void {
  const payload = JSON.stringify(body)
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  })
  response.end(payload)
}

function tokenValid(request: IncomingMessage, expected: string | undefined): boolean {
  if (!expected) return true
  const header = request.headers.authorization ?? ""
  const presented = header.startsWith("Bearer ") ? header.slice(7) : ""
  const a = Buffer.from(presented)
  const b = Buffer.from(expected)
  return a.length === b.length && timingSafeEqual(a, b)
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

export function createMcpHttpServer(call: ToolHandler, options: McpHttpOptions = {}): Server {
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
      if (!tokenValid(request, options.token)) {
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
export function serveMcpHttp(
  call: ToolHandler,
  port: number,
  options: McpHttpOptions = {},
): Promise<Server> {
  const server = createMcpHttpServer(call, options)
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "0.0.0.0", () => resolve(server))
  })
}
