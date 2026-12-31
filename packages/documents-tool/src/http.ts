import type { Server } from "node:http"
import {
  createMcpHttpServer as createSharedMcpHttpServer,
  serveMcpHttp as serveSharedMcpHttp,
  type McpHttpOptions,
} from "@openchat/mcp-http"
import { handleRpc, type ToolCall } from "./mcp"

/**
 * HTTP transport for the documents MCP tool (issue #107): the same pure
 * `handleRpc` the stdio entry uses, behind the shared stateless transport in
 * `@openchat/mcp-http`. The bearer token is required by construction there
 * (no fail-open path); the entrypoint additionally refuses to start without
 * one via `requireMcpHttpToken`.
 */
export { MCP_HTTP_PATH, requireMcpHttpToken } from "@openchat/mcp-http"
export type { McpHttpOptions } from "@openchat/mcp-http"

export function createMcpHttpServer(call: ToolCall, options: McpHttpOptions): Server {
  return createSharedMcpHttpServer(call, (message, fn, principal) =>
    handleRpc(message, fn, principal, options.principal !== undefined), options)
}

/** Listens on all interfaces; the compose network, not the bind, is the boundary. */
export function serveMcpHttp(
  call: ToolCall,
  port: number,
  options: McpHttpOptions,
): Promise<Server> {
  return serveSharedMcpHttp(call, (message, fn, principal) =>
    handleRpc(message, fn, principal, options.principal !== undefined), port, options)
}
