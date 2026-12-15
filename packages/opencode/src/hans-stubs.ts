import type {
  BackgroundJob,
  CompactionOutcome,
  CreateWorktreeRequest,
  FormAnswer,
  FormRequest,
  InboxEntry,
  PermissionDecision,
  PermissionRequest,
  ProviderInfo,
  ProviderOAuthAttempt,
  WorktreeInfo,
} from "@openchat/contracts"
import type {
  AppsSnapshot,
  CompactOptions,
  ProviderAttemptInput,
  ProviderKeyInput,
  ProviderOAuthInput,
  ProviderOAuthStatus,
  SearchInput,
  SearchOutcome,
} from "./index"

import { BackendError } from "./errors"

/**
 * ChatBackend surface that Hans does not provide in phase 1. Each gap cites
 * the tracking issue on all-the-rest/hans, or documents the absent surface.
 */
export class HansStubSurface {
  async putInstruction(_sessionID: string, _key: string, _value: string): Promise<void> {
    // Hans has no per-session instruction entries surface.
    throw new BackendError(
      "unsupported",
      "Hans has no per-session instruction entries endpoint",
    )
  }

  async forkSession(_sessionID: string, _beforeMessageID: string): Promise<never> {
    // Hans has no session fork endpoint yet.
    throw new BackendError("unsupported", "Hans does not support session forking yet (hans#55)")
  }

  async listProviders(): Promise<ProviderInfo[]> {
    return []
  }

  async connectProviderKey(_input: ProviderKeyInput): Promise<void> {
    throw new BackendError(
      "unsupported",
      "Hans does not expose provider configuration yet (hans#60)",
    )
  }

  async startProviderOAuth(_input: ProviderOAuthInput): Promise<ProviderOAuthAttempt> {
    throw new BackendError(
      "unsupported",
      "Hans does not expose provider OAuth yet (hans#60)",
    )
  }

  async providerOAuthStatus(_input: {
    providerID: string
    attemptID: string
  }): Promise<ProviderOAuthStatus> {
    throw new BackendError(
      "unsupported",
      "Hans does not expose provider OAuth yet (hans#60)",
    )
  }

  async completeProviderOAuth(_input: ProviderAttemptInput): Promise<void> {
    throw new BackendError(
      "unsupported",
      "Hans does not expose provider OAuth yet (hans#60)",
    )
  }

  async cancelProviderOAuth(_input: { providerID: string; attemptID: string }): Promise<void> {
    throw new BackendError(
      "unsupported",
      "Hans does not expose provider OAuth yet (hans#60)",
    )
  }

  async listPermissions(_sessionID: string): Promise<PermissionRequest[]> {
    // Hans enforces tool permissions in server policy; there is no interactive
    // permission request surface yet (hans#56).
    return []
  }

  async replyPermission(
    _sessionID: string,
    requestID: string,
    _decision: PermissionDecision,
  ): Promise<void> {
    throw new BackendError("not_found", `Unknown permission request: ${requestID}`)
  }

  async listForms(_sessionID: string): Promise<FormRequest[]> {
    // Hans has no interactive form surface yet (hans#56).
    return []
  }

  async replyForm(_sessionID: string, formID: string, _answer: FormAnswer): Promise<void> {
    throw new BackendError("not_found", `Unknown form: ${formID}`)
  }

  async listApps(): Promise<AppsSnapshot> {
    throw new BackendError("unsupported", "Hans does not expose MCP apps and skills yet (hans#58)")
  }

  async connectApp(_name: string): Promise<void> {
    throw new BackendError("unsupported", "Hans does not expose MCP apps and skills yet (hans#58)")
  }

  async disconnectApp(_name: string): Promise<void> {
    throw new BackendError("unsupported", "Hans does not expose MCP apps and skills yet (hans#58)")
  }

  async search(_input: SearchInput): Promise<SearchOutcome> {
    throw new BackendError("unsupported", "Hans does not expose search yet (hans#59)")
  }

  async compact(_sessionID: string, _options?: CompactOptions): Promise<CompactionOutcome> {
    throw new BackendError("unsupported", "Hans does not expose compaction yet (hans#54)")
  }

  async listJobs(): Promise<BackgroundJob[]> {
    throw new BackendError("unsupported", "Hans does not expose background jobs yet (hans#59)")
  }

  async listWorktrees(): Promise<WorktreeInfo[]> {
    throw new BackendError("unsupported", "Hans does not expose worktrees yet (hans#59)")
  }

  async createWorktree(_input: CreateWorktreeRequest): Promise<WorktreeInfo> {
    throw new BackendError("unsupported", "Hans does not expose worktrees yet (hans#59)")
  }

  async removeWorktree(_directory: string, _force: boolean): Promise<void> {
    throw new BackendError("unsupported", "Hans does not expose worktrees yet (hans#59)")
  }

  async listInbox(_sessionID: string): Promise<InboxEntry[]> {
    return []
  }

  async cancelQueued(_sessionID: string, messageID: string): Promise<void> {
    throw new BackendError("not_found", `Unknown queued message: ${messageID}`)
  }
}
