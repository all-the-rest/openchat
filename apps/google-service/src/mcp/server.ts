import { createServer, type Server } from "node:http"
import { createMcpRequestHandler } from "@openchat/mcp-http"
import { handleCalendarRpc } from "./calendar"
import { handleGmailRpc } from "./gmail"
import type { ToolCall } from "./common"

/**
 * The MCP listener of the Google service (#106, decision 5): one process, one
 * port, two paths. `/gmail/mcp` and `/calendar/mcp` each build their own
 * request handler with their own bearer token, so a token for one path is
 * rejected on the other. `/healthz` stays unauthenticated like the siblings.
 */

export const GMAIL_MCP_PATH = "/gmail/mcp"
export const CALENDAR_MCP_PATH = "/calendar/mcp"
export const DEFAULT_MCP_PORT = 8806

export interface GoogleMcpEndpoint {
  /** Per-path bearer Hans must present; independent of the other path. */
  token: string
  call: ToolCall
}

export interface GoogleMcpOptions {
  gmail: GoogleMcpEndpoint
  calendar: GoogleMcpEndpoint
}

export function createGoogleMcpServer(options: GoogleMcpOptions): Server {
  const gmail = createMcpRequestHandler(options.gmail.call, handleGmailRpc, {
    token: options.gmail.token,
    path: GMAIL_MCP_PATH,
  })
  const calendar = createMcpRequestHandler(options.calendar.call, handleCalendarRpc, {
    token: options.calendar.token,
    path: CALENDAR_MCP_PATH,
  })
  return createServer((request, response) => {
    const path = new URL(request.url ?? "/", "http://127.0.0.1").pathname
    if (path === CALENDAR_MCP_PATH) return calendar(request, response)
    // `/gmail/mcp`, `/healthz` and unknown paths: the Gmail handler answers
    // the health check and the fixed 404 for everything that is not its path.
    return gmail(request, response)
  })
}

/** Listens on all interfaces; the compose network, not the bind, is the boundary. */
export function serveGoogleMcp(port: number, options: GoogleMcpOptions): Promise<Server> {
  const server = createGoogleMcpServer(options)
  return new Promise((resolve, reject) => {
    server.once("error", reject)
    server.listen(port, "0.0.0.0", () => resolve(server))
  })
}
