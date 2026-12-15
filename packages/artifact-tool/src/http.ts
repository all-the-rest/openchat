import type { Server } from "node:http"
import {
  createMcpHttpServer as createSharedMcpHttpServer,
  serveMcpHttp as serveSharedMcpHttp,
  type McpHttpOptions,
} from "@openchat/mcp-http"
import { handleRpc, type ToolHandler } from "./mcp"

/**
 * HTTP transport for the artifact MCP tool (issue #65): the same pure
 * `handleRpc` the stdio entry uses, behind the shared stateless transport in
 * `@openchat/mcp-http`. The bearer token is required by construction there
 * (no fail-open path); the entrypoint additionally refuses to start without
 * one via `requireMcpHttpToken`.
 */
export { MCP_HTTP_PATH, requireMcpHttpToken } from "@openchat/mcp-http"
export type { McpHttpOptions } from "@openchat/mcp-http"

export function createMcpHttpServer(call: ToolHandler, options: McpHttpOptions): Server {
  return createSharedMcpHttpServer(call, handleRpc, options)
}

/** Listens on all interfaces; the compose network, not the bind, is the boundary. */
export function serveMcpHttp(
  call: ToolHandler,
  port: number,
  options: McpHttpOptions,
): Promise<Server> {
  return serveSharedMcpHttp(call, handleRpc, port, options)
}
