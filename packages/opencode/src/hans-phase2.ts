import { EVENT } from "@openchat/contracts"
import type {
  BackgroundJob,
  CreateWorktreeRequest,
  FormAnswer,
  PermissionDecision,
  PermissionRequest,
  ProviderInfo,
  WorktreeInfo,
} from "@openchat/contracts"
import type {
  AppsSnapshot,
  ProviderKeyInput,
  SearchInput,
  SearchOutcome,
} from "./index"
import type { HansClient } from "./hans-client"
import { normalizeApps, toggleHansApp } from "./hans-mcp"
import { hansPermissionDecision, normalizePermissions } from "./hans-gates"
import { asRecord } from "./hans-normalize"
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
    await this.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionID)}/permissions/${encodeURIComponent(requestID)}/reply`,
      { decision: mapped },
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
