import type {
  CompactionOutcome,
  FormRequest,
  InboxEntry,
  ProviderOAuthAttempt,
} from "@openchat/contracts"
import type {
  CompactOptions,
  ProviderAttemptInput,
  ProviderOAuthInput,
  ProviderOAuthStatus,
} from "./index"

import { BackendError } from "./errors"

/**
 * ChatBackend surface this adapter still stubs: gaps Hans does not implement
 * yet, plus endpoints Hans recently shipped that are deferred to phase 2b.
 * Each stub cites the tracking issue on all-the-rest/hans, or documents the
 * absent surface. Phase-2 wired surfaces live in `HansPhase2Surface`.
 */
export class HansStubSurface {
  async putInstruction(_sessionID: string, _key: string, _value: string): Promise<void> {
    // Hans now has per-agent instructions and rules (hans#64), but this
    // contract method is per-session instruction entries and does not map.
    throw new BackendError(
      "unsupported",
      "Hans instructions are per-agent, not per-session entries (hans#64)",
    )
  }

  async forkSession(_sessionID: string, _beforeMessageID: string): Promise<never> {
    // Hans ships `POST /api/sessions/:id/fork` (hans#55); adapter wiring is
    // deferred to phase 2b.
    throw new BackendError("unsupported", "Hans session forking is not wired yet (hans#55)")
  }

  async startProviderOAuth(_input: ProviderOAuthInput): Promise<ProviderOAuthAttempt> {
    // Hans onboarding is API-key-only; there are no OAuth routes (hans#60).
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

  async listForms(_sessionID: string): Promise<FormRequest[]> {
    // Hans exposes only `POST .../forms/:id/reply`; there is no form list route
    // (forms arrive as transient turn frames / global events, Hans #51/#56).
    return []
  }

  async compact(_sessionID: string, _options?: CompactOptions): Promise<CompactionOutcome> {
    // Hans ships `POST /api/sessions/:id/compact` (hans#54); adapter wiring is
    // deferred to phase 2b.
    throw new BackendError("unsupported", "Hans manual compaction is not wired yet (hans#54)")
  }

  async listInbox(_sessionID: string): Promise<InboxEntry[]> {
    // Hans ships `GET /api/sessions/:id/inbox` (hans#57); adapter wiring is
    // deferred to phase 2b.
    return []
  }

  async cancelQueued(_sessionID: string, messageID: string): Promise<void> {
    // Hans ships `DELETE /api/sessions/:id/inbox/:entryId` (hans#57) but the
    // adapter does not surface inbox entries yet.
    throw new BackendError("not_found", `Unknown queued message: ${messageID}`)
  }
}
