import type {
  AppStatus,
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
import { BackendError } from "./errors"
import { clone } from "./fake-parts"
import { FakeAppInventory, type FakeAppInventoryOptions, type FakeServerRow } from "./fake-apps"
import { applyFakeFilesystemRefresh, type FakeToolRow } from "./fake-mcp-refresh"

/**
 * MCP admin/tool state of the fake inventory (#70/#71): user-created servers
 * and their seeded tool policies. Split from `fake-apps.ts` so neither file
 * breaches the length budget; this subclass owns the tool rows while the
 * base owns the server rows and the connect/disconnect lifecycle.
 */

const CREATED_SERVER_TOOLS: readonly FakeToolRow[] = [
  {
    name: "ping",
    description: "Fake connectivity probe tool.",
    classification: "read",
    enabled: false,
    mode: "ask",
    pending: true,
    approved: false,
    inputSchema: { type: "object", properties: {} },
  },
]

const DEFAULT_TOOLS: Readonly<Record<string, readonly FakeToolRow[]>> = {
  filesystem: [
    {
      name: "read_file",
      description: "Read a workspace file.",
      classification: "read",
      enabled: true,
      mode: "allow",
      pending: false,
      approved: true,
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    },
    {
      name: "write_file",
      description: "Write a workspace file.",
      classification: "write",
      enabled: true,
      mode: "ask",
      pending: false,
      approved: true,
      inputSchema: {
        type: "object",
        properties: { path: { type: "string" }, content: { type: "string" } },
      },
    },
    {
      name: "stat_file",
      description: "Show metadata for a workspace file.",
      classification: "read",
      enabled: true,
      mode: "allow",
      pending: false,
      approved: true,
      inputSchema: { type: "object", properties: { path: { type: "string" } } },
    },
  ],
  github: [
    {
      name: "create_issue",
      description: "Create an issue in a repository.",
      classification: "write",
      enabled: false,
      mode: "ask",
      pending: true,
      approved: false,
      inputSchema: {
        type: "object",
        properties: { repo: { type: "string" }, title: { type: "string" } },
      },
    },
  ],
}

export class FakeMcpInventory extends FakeAppInventory {
  private readonly toolsByServer = new Map<string, FakeToolRow[]>()
  private readonly refreshedServers = new Set<string>()

  constructor(options: FakeAppInventoryOptions = {}) {
    super(options)
    for (const [name, tools] of Object.entries(DEFAULT_TOOLS)) {
      this.toolsByServer.set(name, tools.map((tool) => ({ ...tool })))
    }
  }

  /**
   * Creates one user server (the fake admin surface). Seeded rows are
   * operator-managed; a created row starts `disabled` with one
   * pending-review probe tool, mirroring Hans' seeded policy state.
   */
  async createServer(input: CreateMcpServerRequest): Promise<CreatedMcpServer> {
    this.requireAvailable()
    const name = input.name.trim()
    if (name.length === 0) throw new BackendError("invalid", "An app name is required")
    if (input.url.trim().length === 0) {
      throw new BackendError("invalid", "A server url is required")
    }
    const auth = input.auth
    if (
      auth &&
      ((auth.kind === "none" && (auth.name !== undefined || auth.value !== undefined)) ||
        (auth.kind === "header" && auth.value === undefined) ||
        (auth.kind === "bearer" && (auth.value === undefined || auth.name !== undefined)))
    ) {
      throw new BackendError(
        "invalid",
        "auth: none takes no name/value, header and bearer require a value, bearer takes no name",
      )
    }
    if (this.servers.some((row) => row.name === name)) {
      throw new BackendError("conflict", "MCP server already exists")
    }
    const description = input.description?.trim() ?? ""
    this.servers.push({
      name,
      title: description || name,
      summary: description,
      status: "disabled",
      managedBy: "api",
      url: input.url,
    })
    this.toolsByServer.set(name, CREATED_SERVER_TOOLS.map((tool) => ({ ...tool })))
    return {
      name,
      description: description || null,
      transport: "url",
      status: "disabled",
      managedBy: "api",
    }
  }

  /**
   * Probes one server without changing its stored status, like Hans: a
   * created row that is reachable answers ready while staying `disabled`
   * until connected; every other row follows its stored status.
   */
  async testServer(raw: string): Promise<McpServerTestResult> {
    this.requireAvailable()
    const server = this.find(raw)
    if (this.probeCreatedReachable(server)) {
      const tools = this.toolsOf(server.name)
      return {
        name: server.name,
        status: "ready",
        error: null,
        protocolVersion: "fake-1",
        tools: tools.map((tool) => tool.name),
        toolCount: tools.length,
      }
    }
    return this.testResult(server)
  }

  /** Reconnects one server: `needs_auth` heals, `failed` stays failed. */
  async reconnectServer(raw: string): Promise<McpServerTestResult> {
    this.requireAvailable()
    const server = this.find(raw)
    // An operator-disabled server does not reconnect; like Hans the answer
    // carries `disabled: true` with an unavailable probe instead of throwing.
    // A reachable user-created row reconnects (sync + connect); an
    // unreachable one stays disabled, mirroring Hans' disabled answer.
    if (this.probeCreatedReachable(server)) {
      server.status = "connected"
      delete server.error
    }
    if (server.status === "needs_auth" || server.status === "pending") {
      server.status = "connected"
      delete server.error
    }
    const result = this.testResult(server)
    result.disabled = server.status === "disabled"
    return result
  }

  /** Removes a user-created server; operator-managed rows refuse. */
  async deleteServer(raw: string): Promise<void> {
    this.requireAvailable()
    const server = this.find(raw)
    if (server.managedBy !== "api") {
      throw new BackendError("conflict", "server is operator-managed")
    }
    this.servers.splice(this.servers.indexOf(server), 1)
    this.toolsByServer.delete(server.name)
  }

  async listTools(raw: string): Promise<McpServerTools> {
    this.requireAvailable()
    return this.detail(this.find(raw))
  }

  /**
   * Refresh re-reads the fake's tool rows; the first `filesystem` refresh
   * applies the deterministic discovered change (see `fake-mcp-refresh.ts`)
   * and every later one is a plain re-read.
   */
  async refreshTools(raw: string): Promise<McpServerTools> {
    this.requireAvailable()
    const server = this.find(raw)
    if (server.name === "filesystem" && !this.refreshedServers.has(server.name)) {
      this.refreshedServers.add(server.name)
      applyFakeFilesystemRefresh(this.toolsOf(server.name))
    }
    return this.detail(server)
  }

  async approveTools(
    raw: string,
    input: ApproveMcpToolsRequest,
  ): Promise<McpServerTools> {
    this.requireAvailable()
    const server = this.find(raw)
    const tools = this.toolsOf(server.name)
    if (input.all === true) {
      for (const tool of tools) {
        tool.pending = false
        tool.approved = true
        tool.approvedDescription = tool.description
        tool.approvedClassification = tool.classification
      }
      return this.detail(server)
    }
    const wanted = input.tools ?? []
    if (wanted.length === 0) {
      throw new BackendError(
        "invalid",
        "Provide either tools or all: true, not both and not neither",
      )
    }
    for (const name of wanted) {
      if (!tools.some((tool) => tool.name === name)) {
        throw new BackendError("not_found", "Unknown MCP tool")
      }
    }
    for (const tool of tools) {
      if (wanted.includes(tool.name)) {
        tool.pending = false
        tool.approved = true
        tool.approvedDescription = tool.description
        tool.approvedClassification = tool.classification
      }
    }
    return this.detail(server)
  }

  async setToolPolicy(
    raw: string,
    toolName: string,
    patch: SetMcpToolPolicyRequest,
  ): Promise<McpToolPolicy> {
    this.requireAvailable()
    const server = this.find(raw)
    if (patch.enabled === undefined && patch.mode === undefined) {
      throw new BackendError("invalid", "Provide at least one of enabled or mode")
    }
    const tool = this.findTool(server.name, toolName)
    if (tool.pending && patch.enabled === true) {
      throw new BackendError("conflict", "pending tool cannot be enabled before approval")
    }
    if (patch.enabled !== undefined) tool.enabled = patch.enabled
    if (patch.mode !== undefined) tool.mode = patch.mode
    return this.toolView(server.name, tool)
  }

  /** Runs one fake tool: policy gates first, then a deterministic echo. */
  async runTool(
    raw: string,
    toolName: string,
    input: RunMcpToolRequest,
  ): Promise<McpToolRunResult> {
    this.requireAvailable()
    const server = this.find(raw)
    const tool = this.findTool(server.name, toolName)
    if (tool.pending || !tool.enabled) {
      throw new BackendError("conflict", "MCP tool is not available")
    }
    if (tool.mode === "block") {
      throw new BackendError("conflict", "MCP tool is blocked by policy")
    }
    if (tool.mode === "ask" && input.approved !== true) {
      throw new BackendError("conflict", "MCP tool run requires approval (mode: ask)")
    }
    return {
      server: server.name,
      tool: tool.name,
      ok: true,
      result: { arguments: clone(input.arguments) },
    }
  }

  /**
   * Whether a user-created row's endpoint probes reachable, decided
   * deterministically from its hostname (`unreachable` never answers), so
   * the add -> discover -> test flow is reachable end to end on the fake.
   * Pure: the caller decides what a reachable answer may change (the probe
   * nothing, reconnect the runtime status), mirroring Hans.
   */
  private probeCreatedReachable(server: FakeServerRow): boolean {
    if (server.managedBy !== "api" || server.status !== "disabled") return false
    try {
      return !new URL(server.url ?? "").hostname.includes("unreachable")
    } catch {
      return false
    }
  }

  private testResult(server: FakeServerRow): McpServerTestResult {
    const ready = server.status === "connected" || server.status === "pending"
    const status = ready
      ? "ready"
      : server.status === "needs_auth"
        ? "needs_auth"
        : "unavailable"
    return {
      name: server.name,
      status,
      error:
        status === "needs_auth"
          ? "authentication_failed"
          : status === "ready"
            ? null
            : "unavailable",
      protocolVersion: status === "ready" ? "fake-1" : null,
      tools: ready ? this.toolsOf(server.name).map((tool) => tool.name) : [],
      toolCount: ready ? this.toolsOf(server.name).length : 0,
    }
  }

  private detail(server: FakeServerRow): McpServerTools {
    const statusWord: Record<AppStatus, string> = {
      connected: "ready",
      pending: "starting",
      failed: "failed",
      disabled: "disabled",
      needs_auth: "needs_auth",
    }
    return {
      name: server.name,
      status: statusWord[server.status],
      protocolVersion: server.status === "connected" ? "fake-1" : null,
      eventsCapable: false,
      disabled: server.status === "disabled",
      description: server.summary || null,
      tools: this.toolsOf(server.name).map((tool) => this.toolView(server.name, tool)),
    }
  }

  private toolView(serverName: string, tool: FakeToolRow): McpToolPolicy {
    return {
      server: serverName,
      name: tool.name,
      description: tool.description,
      classification: tool.classification,
      enabled: tool.enabled,
      mode: tool.mode,
      pending: tool.pending,
      approved: tool.approved,
      status: tool.pending ? "pending-review" : "approved",
      ...(tool.fingerprint ? { fingerprint: tool.fingerprint } : {}),
      ...("approvedDescription" in tool
        ? { approvedDescription: tool.approvedDescription ?? null }
        : {}),
      ...("approvedClassification" in tool
        ? { approvedClassification: tool.approvedClassification ?? null }
        : {}),
      ...(tool.inputSchema !== undefined ? { inputSchema: clone(tool.inputSchema) } : {}),
    }
  }

  private toolsOf(serverName: string): FakeToolRow[] {
    return this.toolsByServer.get(serverName) ?? []
  }

  private findTool(serverName: string, rawTool: string): FakeToolRow {
    const name = rawTool.trim()
    if (name.length === 0) throw new BackendError("invalid", "A tool name is required")
    const tool = this.toolsOf(serverName).find((entry) => entry.name === name)
    if (!tool) throw new BackendError("not_found", "Unknown MCP tool")
    return tool
  }
}
