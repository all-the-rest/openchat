import type {
  ApproveMcpToolsRequest,
  CreateMcpServerRequest,
  CreatedMcpServer,
  McpServerTestResult,
  McpServerTools,
  McpToolPolicy,
  McpToolRunResult,
  RunMcpToolRequest,
  SetMcpToolPolicyRequest,
} from "@openchat/contracts"

/** The shared JSON transport from `client.ts`; injected like the other splits. */
type Request = <T>(path: string, init?: RequestInit) => Promise<T>

/** Server names come from the host, so they are encoded like any path segment. */
const appPath = (name: string) => `/api/apps/${encodeURIComponent(name)}`

/**
 * MCP server administration endpoints (#70) and per-tool controls (#71):
 * create, probe, reconnect, remove, the tool inventory, refresh/approve,
 * per-tool enable/mode patches and permission-gated runs. The create
 * credential rides this one request to the BFF and is never read back.
 * Mutation answers carry the host's refreshed row/detail, so callers can
 * replace local state from the host answer instead of guessing.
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

    /** The discovered tool inventory of one server with its policy state. */
    listMcpTools(name: string): Promise<McpServerTools> {
      return request<McpServerTools>(`${appPath(name)}/tools`)
    },

    /** Re-discovers one server's tools; answers the refreshed detail. */
    refreshMcpTools(name: string): Promise<McpServerTools> {
      return request<McpServerTools>(`${appPath(name)}/tools/refresh`, {
        method: "POST",
        body: JSON.stringify({}),
      })
    },

    /** Approves pending tools (one list, or every pending tool with `all`). */
    approveMcpTools(name: string, input: ApproveMcpToolsRequest): Promise<McpServerTools> {
      return request<McpServerTools>(`${appPath(name)}/tools/approve`, {
        method: "POST",
        body: JSON.stringify(input),
      })
    },

    /** Patches one tool's enabled/mode; answers its refreshed policy row. */
    setMcpToolPolicy(
      name: string,
      tool: string,
      patch: SetMcpToolPolicyRequest,
    ): Promise<McpToolPolicy> {
      return request<McpToolPolicy>(
        `${appPath(name)}/tools/${encodeURIComponent(tool)}`,
        { method: "PATCH", body: JSON.stringify(patch) },
      )
    },

    /** Runs one tool under its policy (`approved` answers an ask-mode tool). */
    runMcpTool(
      name: string,
      tool: string,
      input: RunMcpToolRequest,
    ): Promise<McpToolRunResult> {
      return request<McpToolRunResult>(
        `${appPath(name)}/tools/${encodeURIComponent(tool)}/run`,
        { method: "POST", body: JSON.stringify(input) },
      )
    },
  }
}
