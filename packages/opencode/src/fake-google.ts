import type {
  GoogleCallbackExchange,
  GoogleConnectState,
  GoogleLoginUrl,
  GoogleStatus,
} from "@openchat/contracts"
import { BackendError } from "./errors"

/**
 * The fake's Google connect state (#87). Deterministic and in-memory: the
 * login URL is a same-origin callback URL carrying a counter-based
 * code/state pair, so the full BFF callback round trip (state-cookie
 * binding included) runs in tests and E2E without a Google account. The
 * exchange consumes the pair single-use and flips the status to
 * `connected`; anything else is `invalid`, mirroring Hans' fixed codes.
 * No token exists here — the fake's account/scopes are display fixtures.
 */
export const FAKE_GOOGLE_ACCOUNT = "owner@example.com"
export const FAKE_GOOGLE_SCOPES = [
  "gmail.modify",
  "calendar.events",
  "calendar.calendarlist.readonly",
] as const

export class FakeGoogleConnect {
  private state: GoogleConnectState
  private account: string | null
  private scopes: string[]
  private pending: GoogleCallbackExchange | null = null
  private counter = 0

  constructor(initial: GoogleConnectState = "disconnected") {
    this.state = initial
    // Only the grant-bearing states carry an account/scopes fixture (#288):
    // `not_configured` is an instance setup state, not a signed-in account.
    const granted = initial === "connected" || initial === "needs_auth"
    this.account = granted ? FAKE_GOOGLE_ACCOUNT : null
    this.scopes = granted ? [...FAKE_GOOGLE_SCOPES] : []
  }

  status(): GoogleStatus {
    return {
      state: this.state,
      account: this.account,
      scopes: [...this.scopes],
    }
  }

  loginUrl(): GoogleLoginUrl {
    if (this.state === "not_configured") {
      throw new BackendError("unsupported", "Google is not configured on this instance")
    }
    this.counter += 1
    const pair: GoogleCallbackExchange = {
      code: `fake-code-${this.counter}`,
      state: `fake-state-${this.counter}`,
    }
    this.pending = pair
    const params = new URLSearchParams({ code: pair.code, state: pair.state })
    return { url: `/api/auth/google/callback?${params.toString()}` }
  }

  exchange(input: GoogleCallbackExchange): void {
    if (
      this.pending === null ||
      input.code !== this.pending.code ||
      input.state !== this.pending.state
    ) {
      throw new BackendError("invalid", "The Google callback was rejected")
    }
    this.pending = null
    this.state = "connected"
    this.account = FAKE_GOOGLE_ACCOUNT
    this.scopes = [...FAKE_GOOGLE_SCOPES]
  }

  disconnect(): void {
    this.pending = null
    this.state = "disconnected"
    this.account = null
    this.scopes = []
  }

  /** Fake-mode control: drive the status for tests/E2E (needs_auth entry). */
  setStateForTest(state: GoogleConnectState): GoogleStatus {
    if (state === "disconnected" || state === "not_configured") {
      this.pending = null
      this.state = state
      this.account = null
      this.scopes = []
    } else {
      this.pending = null
      this.state = state
      this.account = FAKE_GOOGLE_ACCOUNT
      this.scopes = [...FAKE_GOOGLE_SCOPES]
    }
    return this.status()
  }
}
