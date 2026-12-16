import { EVENT } from "@openchat/contracts"
import type {
  AgentInstructions,
  ApproveMcpToolsRequest,
  BackgroundJob,
  CreateCustomRuleRequest,
  CreateMcpServerRequest,
  CreatedMcpServer,
  CustomRule,
  CreateWorktreeRequest,
  FormAnswer,
  McpServerEvents,
  McpServerTestResult,
  McpServerTools,
  McpToolPolicy,
  McpToolRunResult,
  PermissionDecision,
  PermissionRequest,
  ProviderInfo,
  RunMcpToolRequest,
  SetMcpToolPolicyRequest,
  UpdateCustomRuleRequest,
  WorktreeInfo,
} from "@openchat/contracts"
import type {
  AppsSnapshot,
  ProviderKeyInput,
  SearchInput,
  SearchOutcome,
} from "./index"
import type { HansClient } from "./hans-client"
import {
  createHansMcpServer,
  deleteHansMcpServer,
  reconnectHansMcpServer,
  testHansMcpServer,
} from "./hans-mcp-admin"
import { normalizeApps, toggleHansApp } from "./hans-mcp"
import {
  approveHansMcpTools,
  listHansMcpServerEvents,
  listHansMcpTools,
  refreshHansMcpTools,
  runHansMcpTool,
  setHansMcpToolPolicy,
} from "./hans-mcp-tools"
import {
  createHansRule,
  deleteHansRule,
  getHansAgentInstructions,
  listHansRules,
  putHansAgentInstructions,
  updateHansRule,
} from "./hans-policy"
import { hansPermissionDecision, normalizePermissions } from "./hans-gates"
import { asRecord } from "./hans-records"
import { normalizeJobs } from "./hans-jobs"
import { connectHansProviderKey, listHansProviders } from "./hans-providers"
import { normalizeSearchOutcome } from "./hans-search"
import { HansGateReplies } from "./hans-gate-replies"
import { HansStubSurface } from "./hans-stubs"
import {
  createHansWorktree,
  listHansWorktrees,
  removeHansWorktree,
} from "./hans-worktrees"

/**
 * Phase-2 Hans surfaces wired to the endpoints that landed in Hans's local
 * integration branch: gates (#56), MCP inventory/toggles (#58), jobs,
 * worktrees and search (#59), and admin providers (#60). Every mapping keeps
 * Hans-controlled strings sanitized and fails closed on malformed rows.
 */
export class HansPhase2Surface extends HansStubSurface {
  protected readonly client: HansClient
  protected readonly workspace: string
  /** Shared with turn-frame emission so replies fire at most once per id. */
  protected readonly gateReplies = new HansGateReplies()

  constructor(
    client: HansClient,
    workspace: string,
    private readonly emitEvent: (
      type: string,
      data: Record<string, unknown>,
    ) => void = () => undefined,
  ) {
    super()
    this.client = client
    this.workspace = workspace
  }

  async listPermissions(sessionID: string): Promise<PermissionRequest[]> {
    const raw = await this.client.requestJson<unknown>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionID)}/permissions`,
    )
    return normalizePermissions(
      asRecord(raw)?.data,
      sessionID,
      this.client.sanitize,
    )
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: PermissionDecision,
  ): Promise<void> {
    const mapped = hansPermissionDecision(decision)
    // #73 standing rules: Hans derives an `auto` rule from the stored
    // request only when the reply carries `allowAsRule` (gate_http.rs);
    // without it `always` would collapse to a plain one-off allow. The
    // host refuses `allowAsRule` with `deny`, so it rides only on allow.
    const body: Record<string, unknown> = { decision: mapped }
    if (decision === "always") body.allowAsRule = true
    await this.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionID)}/permissions/${encodeURIComponent(requestID)}/reply`,
      body,
    )
    const cleanSessionID = this.client.sanitize(sessionID)
    const cleanRequestID = this.client.sanitize(requestID)
    if (
      cleanRequestID.length > 0 &&
      this.gateReplies.claim(EVENT.permissionReplied, cleanRequestID)
    ) {
      this.emitEvent(EVENT.permissionReplied, {
        sessionID: cleanSessionID,
        requestID: cleanRequestID,
        decision,
      })
    }
  }

  async replyForm(
    sessionID: string,
    formID: string,
    answer: FormAnswer,
  ): Promise<void> {
    await this.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionID)}/forms/${encodeURIComponent(formID)}/reply`,
      { answers: answer },
    )
    const cleanSessionID = this.client.sanitize(sessionID)
    const cleanFormID = this.client.sanitize(formID)
    if (cleanFormID.length > 0 && this.gateReplies.claim(EVENT.formReplied, cleanFormID)) {
      this.emitEvent(EVENT.formReplied, {
        sessionID: cleanSessionID,
        id: cleanFormID,
        answer,
      })
    }
  }

  async listApps(): Promise<AppsSnapshot> {
    const raw = await this.client.requestJson<unknown>("GET", "/api/mcp/servers")
    return normalizeApps(raw, this.client.sanitize)
  }

  async connectApp(name: string): Promise<void> {
    await toggleHansApp(this.client, "connect", name)
  }

  async disconnectApp(name: string): Promise<void> {
    await toggleHansApp(this.client, "disconnect", name)
  }

  async createMcpServer(input: CreateMcpServerRequest): Promise<CreatedMcpServer> {
    return createHansMcpServer(this.client, input)
  }

  async testMcpServer(name: string): Promise<McpServerTestResult> {
    return testHansMcpServer(this.client, name)
  }

  async reconnectMcpServer(name: string): Promise<McpServerTestResult> {
    return reconnectHansMcpServer(this.client, name)
  }

  async deleteMcpServer(name: string): Promise<void> {
    await deleteHansMcpServer(this.client, name)
  }

  async listMcpTools(name: string): Promise<McpServerTools> {
    return listHansMcpTools(this.client, name)
  }

  async listMcpServerEvents(name: string): Promise<McpServerEvents> {
    return listHansMcpServerEvents(this.client, name)
  }

  async refreshMcpTools(name: string): Promise<McpServerTools> {
    return refreshHansMcpTools(this.client, name)
  }

  async approveMcpTools(
    name: string,
    input: ApproveMcpToolsRequest,
  ): Promise<McpServerTools> {
    return approveHansMcpTools(this.client, name, input)
  }

  async setMcpToolPolicy(
    name: string,
    tool: string,
    patch: SetMcpToolPolicyRequest,
  ): Promise<McpToolPolicy> {
    return setHansMcpToolPolicy(this.client, name, tool, patch)
  }

  async runMcpTool(
    name: string,
    tool: string,
    input: RunMcpToolRequest,
  ): Promise<McpToolRunResult> {
    return runHansMcpTool(this.client, name, tool, input)
  }

  async getAgentInstructions(agentID: string): Promise<AgentInstructions> {
    return getHansAgentInstructions(this.client, agentID)
  }

  async putAgentInstructions(agentID: string, text: string): Promise<AgentInstructions> {
    return putHansAgentInstructions(this.client, agentID, text)
  }

  async listRules(): Promise<CustomRule[]> {
    return listHansRules(this.client)
  }

  async createRule(input: CreateCustomRuleRequest): Promise<CustomRule> {
    return createHansRule(this.client, input)
  }

  async updateRule(id: string, patch: UpdateCustomRuleRequest): Promise<CustomRule> {
    return updateHansRule(this.client, id, patch)
  }

  async deleteRule(id: string): Promise<void> {
    await deleteHansRule(this.client, id)
  }

  async search(input: SearchInput): Promise<SearchOutcome> {
    // Hans only knows `chats` and `workspace`; other contract sources are
    // reported absent from `available`, never sent as unknown sources.
    const sources = [...new Set(input.sources)].filter(
      (source) => source === "chats" || source === "workspace",
    )
    const raw = await this.client.requestJson<unknown>("POST", "/api/search", {
      query: input.query,
      limit: input.limit,
      sources,
    })
    return normalizeSearchOutcome(raw, this.client.sanitize)
  }

  async listJobs(): Promise<BackgroundJob[]> {
    const raw = await this.client.requestJson<unknown>("GET", "/api/jobs?limit=200")
    return normalizeJobs(asRecord(raw)?.data, this.client.sanitize)
  }

  async listWorktrees(): Promise<WorktreeInfo[]> {
    return listHansWorktrees(this.client, this.workspace)
  }

  async createWorktree(input: CreateWorktreeRequest): Promise<WorktreeInfo> {
    return createHansWorktree(this.client, this.workspace, input)
  }

  async removeWorktree(directory: string, force: boolean): Promise<void> {
    await removeHansWorktree(this.client, this.workspace, directory, force)
  }

  async listProviders(): Promise<ProviderInfo[]> {
    return listHansProviders(this.client)
  }

  async connectProviderKey(input: ProviderKeyInput): Promise<void> {
    await connectHansProviderKey(this.client, input)
  }
}
