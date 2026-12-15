import type {
  CreateMcpServerRequest,
  CreatedMcpServer,
  McpServerTestResult,
  McpServerTools,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

/** Server names come from the host, so they are encoded like any path segment. */
const appPath = (name: string) => `/api/apps/${encodeURIComponent(name)}`

/**
 * MCP server administration endpoints (#70): create, probe, reconnect,
 * remove and the read-only tool inventory the add flow previews. The create
 * credential rides this one request to the BFF and is never read back; the
 * refresh/approve/run controls belong to the per-tool wave (#71) and are
 * deliberately not wired here.
 */
export function mcpAppEndpoints(request: Request) {
  return {
    /** Creates one user MCP server; the BFF answers the stored row. */
    createMcpServer(input: CreateMcpServerRequest): Promise<CreatedMcpServer> {
      return request<CreatedMcpServer>("/api/apps", {
        method: "POST",
        body: JSON.stringify(input),
      })
    },

    /** Probes one server without changing its stored configuration. */
    testMcpServer(name: string): Promise<McpServerTestResult> {
      return request<McpServerTestResult>(`${appPath(name)}/test`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Reconnects one server and answers the probe shape. */
    reconnectMcpServer(name: string): Promise<McpServerTestResult> {
      return request<McpServerTestResult>(`${appPath(name)}/reconnect`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Removes one user-created server; the BFF answers `{ ok: true }`. */
    deleteMcpServer(name: string): Promise<void> {
      return request<void>(appPath(name), {
        method: "DELETE",
        // The BFF requires a JSON content type on state-changing requests.
        body: JSON.stringify({}),
      })
    },

    /** The discovered tool inventory of one server, read-only here. */
    listMcpTools(name: string): Promise<McpServerTools> {
      return request<McpServerTools>(`${appPath(name)}/tools`)
    },
  }
}
