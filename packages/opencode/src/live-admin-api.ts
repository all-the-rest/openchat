import type { OpenCodeClient } from "@opencode/client"
import type {
  AgentInstructions,
  ApproveMcpToolsRequest,
  CreateCustomRuleRequest,
  CreateMcpServerRequest,
  CreatedMcpServer,
  CustomRule,
  McpServerEvents,
  McpServerTestResult,
  McpServerTools,
  McpToolPolicy,
  GoogleCallbackExchange,
  GoogleLoginUrl,
  GoogleStatus,
  McpToolRunResult,
  RunMcpToolRequest,
  SessionHandoff,
  SessionInfo,
  SetMcpToolPolicyRequest,
  UpdateCustomRuleRequest,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import { createLiveMcpServer, deleteLiveMcpServer } from "./live-apps"
import { LiveTaskApi } from "./live-task-api"

/**
 * Admin/policy/session-pause methods of the live backend. Only MCP
 * create/delete have OpenCode equivalents (`experimental.mcp.add/remove`);
 * everything else throws `unsupported` with the accurate reason instead of
 * faking a success: the pinned client offers no MCP probe/reconnect or
 * per-tool inventory/run API, agents are config-defined (list/get only, no
 * instructions endpoint), and there is no rules, handoffs or pause surface.
 * Grouped here so `live.ts` stays within the file-length budget.
 */
export class LiveAdminApi extends LiveTaskApi {
  constructor(
    client: OpenCodeClient,
    protected readonly adminWorkspace: string,
  ) {
    super(client)
  }

  async createMcpServer(input: CreateMcpServerRequest): Promise<CreatedMcpServer> {
    return createLiveMcpServer(this.client, this.adminWorkspace, input)
  }

  async deleteMcpServer(name: string): Promise<void> {
    await deleteLiveMcpServer(this.client, this.adminWorkspace, name)
  }

  async testMcpServer(_name: string): Promise<McpServerTestResult> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host has no MCP probe endpoint; connect and read the server status instead",
    )
  }

  async reconnectMcpServer(_name: string): Promise<McpServerTestResult> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host has no MCP reconnect endpoint",
    )
  }

  async listMcpTools(_name: string): Promise<McpServerTools> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host exposes no per-tool MCP inventory API",
    )
  }

  async listMcpServerEvents(_name: string): Promise<McpServerEvents> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host exposes no MCP event discovery API",
    )
  }

  async refreshMcpTools(_name: string): Promise<McpServerTools> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host exposes no per-tool MCP inventory API",
    )
  }

  async approveMcpTools(
    _name: string,
    _input: ApproveMcpToolsRequest,
  ): Promise<McpServerTools> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host exposes no per-tool MCP policy API",
    )
  }

  async setMcpToolPolicy(
    _name: string,
    _tool: string,
    _patch: SetMcpToolPolicyRequest,
  ): Promise<McpToolPolicy> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host exposes no per-tool MCP policy API",
    )
  }

  async runMcpTool(
    _name: string,
    _tool: string,
    _input: RunMcpToolRequest,
  ): Promise<McpToolRunResult> {
    throw new BackendError(
      "unsupported",
      "The OpenCode host exposes no MCP tool-run API",
    )
  }

  async pauseSession(_sessionID: string): Promise<SessionInfo> {
    throw new BackendError("unsupported", "The OpenCode host has no session pause")
  }

  async resumeSession(_sessionID: string): Promise<SessionInfo> {
    throw new BackendError("unsupported", "The OpenCode host has no session pause")
  }

  async getAgentInstructions(_agentID: string): Promise<AgentInstructions> {
    throw new BackendError(
      "unsupported",
      "OpenCode agents are config-defined and expose no instructions API",
    )
  }

  async putAgentInstructions(
    _agentID: string,
    _text: string,
  ): Promise<AgentInstructions> {
    throw new BackendError(
      "unsupported",
      "OpenCode agents are config-defined and expose no instructions API",
    )
  }

  async listRules(): Promise<CustomRule[]> {
    throw new BackendError("unsupported", "The OpenCode host has no custom-rules API")
  }

  async createRule(_input: CreateCustomRuleRequest): Promise<CustomRule> {
    throw new BackendError("unsupported", "The OpenCode host has no custom-rules API")
  }

  async updateRule(
    _id: string,
    _patch: UpdateCustomRuleRequest,
  ): Promise<CustomRule> {
    throw new BackendError("unsupported", "The OpenCode host has no custom-rules API")
  }

  async deleteRule(_id: string): Promise<void> {
    throw new BackendError("unsupported", "The OpenCode host has no custom-rules API")
  }

  async listSessionHandoffs(_sessionID: string): Promise<SessionHandoff[]> {
    throw new BackendError("unsupported", "The OpenCode host has no session handoffs API")
  }

  async markHandoffHandled(_sessionID: string, _handoffID: string): Promise<void> {
    throw new BackendError("unsupported", "The OpenCode host has no session handoffs API")
  }

  /** Google connect (#87) is Hans-owned (hans#85); the pinned OpenCode
   * client exposes no Google OAuth or token surface at all. */
  async googleStatus(): Promise<GoogleStatus> {
    throw new BackendError("unsupported", "The OpenCode host has no Google connect API")
  }

  async googleLoginUrl(_options?: { redirectUri?: string }): Promise<GoogleLoginUrl> {
    throw new BackendError("unsupported", "The OpenCode host has no Google connect API")
  }

  async exchangeGoogleCallback(_input: GoogleCallbackExchange): Promise<void> {
    throw new BackendError("unsupported", "The OpenCode host has no Google connect API")
  }

  async disconnectGoogle(): Promise<void> {
    throw new BackendError("unsupported", "The OpenCode host has no Google connect API")
  }
}
