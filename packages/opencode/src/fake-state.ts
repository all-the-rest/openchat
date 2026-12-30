import type { FakeCapabilitySelection } from "./fake-capabilities"
import type {
  BackgroundJob,
  FakeScenario,
  GoogleConnectState,
  Message,
  SearchSource,
  SessionInfo,
} from "@openchat/contracts"

/** State of one active fake run; `wake` ends an interruptible pause. */
export interface RunState {
  sessionID: string
  messageID: string
  cancelled: boolean
  wake?: () => void
}

export interface SessionState {
  /** Owner of this fixture's capability operations; seeded old rows have no owner. */
  capabilityOwner?: string
  capabilitySelection?: FakeCapabilitySelection
  info: SessionInfo
  owner?: string
  messages: Message[]
  /** Instruction entries written through `putInstruction`, keyed by entry key. */
  instructions?: Map<string, string>
  /** Completion applied at creation; a later prompt can override it. */
  model?: string
  agent?: string
}

export interface QueuedPrompt {
  /** Id of the queued user message; this is the inbox entry id. */
  messageID: string
  text: string
  created: number
}

/** Last accepted prompt of a session, exposed through the fake-mode probe. */
export interface RecordedPrompt {
  text: string
  model?: string
  variant?: string
  agent?: string
}

export interface FakeBackendOptions {
  /** Scenario for prompts without a prefix. Defaults to `default`. */
  scenario?: FakeScenario
  /**
   * Delay between scripted chunks in milliseconds. Defaults to 15, or 400 for
   * the `slow` scenario. Tests pass 0.
   */
  delayMs?: number
  /** Injected clock for deterministic ids/timestamps. */
  now?: () => number
  workspace?: string
  version?: string
  /** Sources the fake reports as unavailable, for the disabled group state. */
  disabledSources?: readonly SearchSource[]
  /** Sources whose query throws, for a partial failure in the response. */
  failingSources?: readonly SearchSource[]
  /** False simulates a host without an app surface: `listApps` throws. */
  appsAvailable?: boolean
  /** Records connect/disconnect calls, so a test can prove the port is used. */
  onAppAction?: (action: "connect" | "disconnect", name: string) => void
  /** Deterministic background jobs for the `/tasks` page. Empty by default. */
  seedJobs?: readonly BackgroundJob[]
  /** Seeds one parent and one child chat, linked by `parentID`. */
  seedSubagents?: boolean
  /** Seeds one chat with a read-only document part, for E2E (#96 slice 2). */
  seedDocumentParts?: boolean
  /** Seeds empty chats with these exact ids, for tests that pin a session id. */
  seedSessionIDs?: readonly string[]
  /** Tokens each completed assistant turn reports. Defaults to 1 000. */
  usageTokens?: number
  /** False starts with no model, so first-run onboarding is reachable. */
  seedModels?: boolean
  /** How long a fake OAuth attempt stays pending. Defaults to 1 s. */
  oauthDelayMs?: number
  /** Initial Google connect state (#87). Defaults to `disconnected`. */
  googleState?: GoogleConnectState
  /** Seeds the operator-owned gmail-mcp/calendar-mcp rows (#87). */
  googleSidecars?: boolean
}
