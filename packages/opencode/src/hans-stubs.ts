import type {
  FormRequest,
  ProviderOAuthAttempt,
} from "@openchat/contracts"
import type {
  ProviderAttemptInput,
  ProviderOAuthInput,
  ProviderOAuthStatus,
} from "./index"

import { BackendError } from "./errors"

/**
 * ChatBackend surface this adapter still stubs: capabilities Hans has no
 * matching contract for. Each stub cites the tracking issue on
 * all-the-rest/hans, or documents the absent surface. Phase-2 wired surfaces
 * live in `HansPhase2Surface`; phase-3 session surfaces in `HansPhase3Surface`.
 */
export class HansStubSurface {
  async putInstruction(_sessionID: string, _key: string, _value: string): Promise<void> {
    // Hans has per-agent instructions and rules (hans#64), but this contract
    // method is per-session instruction entries and does not map.
    throw new BackendError(
      "unsupported",
      "Hans instructions are per-agent, not per-session entries (hans#64)",
    )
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
}
