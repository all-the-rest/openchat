import type {
  AgentInfo,
  AgentInstructions,
  AppSkill,
  ApproveMcpToolsRequest,
  AutomationRun,
  AppServer,
  BackgroundJob,
  CompactionOutcome,
  CompactionReason,
  CreateCustomRuleRequest,
  CreateMcpServerRequest,
  CreatedMcpServer,
  CreateWorktreeRequest,
  CustomRule,
  EventEnvelope,
  FormAnswer,
  FormRequest,
  InboxEntry,
  McpServerTestResult,
  McpServerEvents,
  McpServerTools,
  McpToolPolicy,
  McpToolRunResult,
  Message,
  ModelInfo,
  ModelRef,
  PermissionDecision,
  PermissionRequest,
  ProviderFormAnswer,
  ProviderInfo,
  ProviderOAuthAttempt,
  RunMcpToolRequest,
  Schedule,
  SearchHit,
  SearchSource,
  ServerInfo,
  SessionContext,
  SessionHandoff,
  SessionInfo,
  SetMcpToolPolicyRequest,
  UpdateCustomRuleRequest,
  WorktreeInfo,
} from "@openchat/contracts"
import type { CreateScheduleInput } from "./schedule-input"

export { BackendError } from "./errors"
export type { BackendErrorCode } from "./errors"
export { WorktreeDirtyError } from "./worktree-errors"
export {
  mapScheduleError,
  normalizeJob,
  normalizeSchedule,
  scheduleWhen,
} from "./live-tasks"

export interface PromptInput {
  text: string
  /** Optional client-generated id for the user message. */
  id?: string
  /**
   * `queue` accepts the prompt while a run is active and starts it when the
   * active run finishes. Without it a second prompt is rejected as `conflict`.
   */
  delivery?: "queue"
  /** Persisted model id; the live adapter applies it before the prompt. */
  model?: string
  /** Persisted variant; applied only when the model still offers it. */
  variant?: string
  /** Persisted agent id; the live adapter applies it before the prompt. */
  agent?: string
  /** Fallback-engine switch target; takes precedence over `model`/`variant`. */
  modelRef?: ModelRef
}

export interface CreateSessionInput {
  title?: string
  /** Absolute workspace directory; the browser never chooses this. */
  directory: string
  /** Per-browser default applied at creation; ignored when unknown. */
  model?: string
  agent?: string
}

/** Kind of provider attempt the browser is polling. */
export type ProviderOAuthStatus = "pending" | "complete" | "failed" | "expired"

export interface ProviderKeyInput {
  providerID: string
  methodID?: string
  /** Forwarded to the host exactly once; adapters must not retain it. */
  key: string
  answer?: ProviderFormAnswer
  label?: string
}

export interface ProviderOAuthInput {
  providerID: string
  methodID: string
  answer?: ProviderFormAnswer
  label?: string
}

export interface ProviderAttemptInput {
  providerID: string
  attemptID: string
  code?: string
}

/**
 * Partial pin/archive update (at least one flag set; absent keeps host value).
 * `unsupported` for `true` on flag-less hosts; clearing one is a no-write success.
 */
export interface SessionFlags {
  pinned?: boolean
  archived?: boolean
}

export interface SearchInput {
  /** Trimmed, validated by the route; 1–200 characters. */
  query: string
  /** Only these sources are queried. */
  sources: readonly SearchSource[]
  /** Per-source cap. */
  limit: number
}

export interface SearchOutcome {
  /** Sources this deployment can query, independent of `input.sources`. */
  available: SearchSource[]
  hits: SearchHit[]
  /** Sources that were requested but failed; the route reports them per group. */
  failed: SearchSource[]
}

/** One compaction call; the caller decides whether to wait for its end. */
export interface CompactOptions {
  /** Idempotency key: a repeated id must not compact the session twice. */
  id?: string
  /**
   * Wait bound for `session.compaction.ended`/`.failed`; omitted or zero
   * returns on acceptance. Divergence: Hans drops `waitMs` (it compacts
   * synchronously and already answers `ended`); fake accepts and waits;
   * live waits up to the bound.
   */
  waitMs?: number
  /** Why the caller asked. The host decides its own reason in live mode. */
  reason?: CompactionReason
}

/** MCP servers and skills of the workspace, as one read of the host. */
export interface AppsSnapshot {
  servers: AppServer[]
  skills: AppSkill[]
}

export interface PromptResult {
  /**
   * Identifies the accepted prompt. The fake returns the assistant message id
   * for an immediate prompt and the user message id for a queued one; the live
   * adapter returns the OpenCode inbox entry id in both cases.
   */
  messageID: string
  /** True when the prompt was accepted into the queue of a running session. */
  queued?: boolean
}

/**
 * The single port the BFF talks to. The fake and the live adapter both
 * implement it; keeping the surface small keeps both adapters honest.
 */
export interface ChatBackend {
  info(): Promise<ServerInfo>
  listSessions(): Promise<SessionInfo[]>
  createSession(input: CreateSessionInput): Promise<SessionInfo>
  /** Renames one chat; throws `not_found` for an unknown session. */
  renameSession(sessionID: string, title: string): Promise<SessionInfo>
  /**
   * Sets the pin/archive flags of one chat and answers the refreshed row.
   * Throws `not_found` for an unknown session — existence comes first on
   * every adapter, uniformly for `pinned: true/false`. A host lacking a flag
   * then throws `unsupported` when the caller sets it to `true`; clearing a
   * flag the host invariantly reports as false (live OpenCode's absent
   * `pinned`) is a no-write success, not an error.
   */
  setSessionFlags(sessionID: string, flags: SessionFlags): Promise<SessionInfo>
  /**
   * Pauses/resumes one chat and answers the refreshed row (idempotent).
   * While paused the host refuses new turns; the adapter maps that refusal
   * to `conflict`. Throws `not_found` for an unknown session and
   * `unsupported` on hosts with no pause concept (live OpenCode).
   */
  pauseSession(sessionID: string): Promise<SessionInfo>
  resumeSession(sessionID: string): Promise<SessionInfo>
  /** Deletes one chat; throws `not_found` for an unknown session. */
  deleteSession(sessionID: string): Promise<void>
  /** Stores one instruction entry for a session, replacing any previous value. */
  putInstruction(sessionID: string, key: string, value: string): Promise<void>
  listMessages(sessionID: string): Promise<Message[]>
  /**
   * Creates a branch from `sessionID` ending before `beforeMessageID`. The
   * original chat is untouched; the fork is marked with `branchOf` and
   * `branchBefore`, never with `parentID`.
   */
  forkSession(sessionID: string, beforeMessageID: string): Promise<SessionInfo>
  /**
   * Runs one prompt turn. Divergences: Hans rejects `variant`/`modelRef.variant` as
   * `unsupported` (live drops an unoffered variant only in its `model` branch and
   * forwards `modelRef.variant` unchecked; fake accepts both), and Hans refuses an
   * agent switch only against its adapter-locally tracked agent; untracked proceed.
   */
  prompt(sessionID: string, input: PromptInput): Promise<PromptResult>
  /** Pending turns of a session, oldest first. */
  listInbox(sessionID: string): Promise<InboxEntry[]>
  /** Removes one pending turn; `messageID` is the id `prompt` returned. */
  cancelQueued(sessionID: string, messageID: string): Promise<void>
  interrupt(sessionID: string): Promise<void>
  listModels(): Promise<ModelInfo[]>
  listAgents(): Promise<AgentInfo[]>
  /**
   * Provider catalogue reduced to the first-run surface. A host without the
   * integration API answers an empty list rather than failing the page.
   */
  listProviders(): Promise<ProviderInfo[]>
  /** Stores and activates an API key; the credential never flows back. */
  connectProviderKey(input: ProviderKeyInput): Promise<void>
  /** Starts an OAuth/device attempt the browser polls. */
  startProviderOAuth(input: ProviderOAuthInput): Promise<ProviderOAuthAttempt>
  providerOAuthStatus(input: {
    providerID: string
    attemptID: string
  }): Promise<ProviderOAuthStatus>
  /** Completes a paste-code attempt; no-op for attempts the host runs itself. */
  completeProviderOAuth(input: ProviderAttemptInput): Promise<void>
  cancelProviderOAuth(input: { providerID: string; attemptID: string }): Promise<void>
  /** Host-wide default; read-only because the API exposes no write. */
  hostDefaultModel(): Promise<ModelInfo | null>
  /** Outstanding permission requests of a session, oldest first. */
  listPermissions(sessionID: string): Promise<PermissionRequest[]>
  /** Answers one request. Throws `not_found` for an unknown request id. */
  replyPermission(
    sessionID: string,
    requestID: string,
    decision: PermissionDecision,
  ): Promise<void>
  /**
   * Open question forms of a session, oldest first. Hans has no form list
   * route and silently answers `[]` (forms arrive as turn frames).
   */
  listForms(sessionID: string): Promise<FormRequest[]>
  /**
   * Answers one form. Throws `not_found` for an unknown id and `conflict` for
   * a form the host already answered or cancelled.
   */
  replyForm(sessionID: string, formID: string, answer: FormAnswer): Promise<void>
  /**
   * MCP servers and skills of the workspace. Throws a `BackendError` when the
   * host cannot answer the capability probe; one failing list must not hide
   * the other.
   */
  listApps(): Promise<AppsSnapshot>
  /** Connects one MCP server by its host-side name. */
  connectApp(name: string): Promise<void>
  disconnectApp(name: string): Promise<void>
  /**
   * Creates one user MCP server and answers the stored row (starts disabled).
   * `input.auth` is written host-side only, never read back. Throws `conflict`
   * (name exists), `invalid` (rejected config), `unsupported` where the host
   * cannot administer servers (or Hans non-admin). Live diverges: its add
   * endpoint reports no detail, so failures stay generic `unavailable`.
   */
  createMcpServer(input: CreateMcpServerRequest): Promise<CreatedMcpServer>
  /** Probes one server without changing its stored config; on Hans/fake a failed probe
   * answers a result (`needs_auth`/`unavailable`), never a throw, but live throws `unsupported`. */
  testMcpServer(name: string): Promise<McpServerTestResult>
  /** Reconnects one server (re-probe + runtime reconnect) and answers the
   * same result shape as `testMcpServer`. */
  reconnectMcpServer(name: string): Promise<McpServerTestResult>
  /** Removes one user-created server. Operator-owned host servers answer `conflict` (Hans/fake);
   * live removal failures are generic `unavailable` — no conflict can be proven there. */
  deleteMcpServer(name: string): Promise<void>
  /** Tool inventory with policy state of one server. Throws `unsupported`
   * on hosts with no per-tool surface (live OpenCode). */
  listMcpTools(name: string): Promise<McpServerTools>
  /** Push-event types one server offers, for event-triggered schedules.
   * Throws `unsupported` on hosts without event discovery (live OpenCode). */
  listMcpServerEvents(name: string): Promise<McpServerEvents>
  /** Re-discovers one server's tools; changed/new tools come back pending
   * review, never silently enabled. Answers the refreshed detail. */
  refreshMcpTools(name: string): Promise<McpServerTools>
  /** Approves pending tools (one list, or every pending tool with `all`). */
  approveMcpTools(name: string, input: ApproveMcpToolsRequest): Promise<McpServerTools>
  /** Patches one tool's enabled/mode (`conflict` when enabling a pending
   * tool before approval) and answers its refreshed policy row. */
  setMcpToolPolicy(name: string, tool: string, patch: SetMcpToolPolicyRequest): Promise<McpToolPolicy>
  /** Runs one tool under its policy: `conflict` when unavailable, blocked,
   * or `ask`-mode without `approved: true`. */
  runMcpTool(name: string, tool: string, input: RunMcpToolRequest): Promise<McpToolRunResult>
  /**
   * Standing instructions of one agent; empty text when none were set.
   * Per-agent by design — unlike `putInstruction`, which is per-session.
   */
  getAgentInstructions(agentID: string): Promise<AgentInstructions>
  /** Stores one agent's instructions (blank clears); the host caps the text
   * at 8000 characters (`invalid` beyond it). Answers the stored text. */
  putAgentInstructions(agentID: string, text: string): Promise<AgentInstructions>
  /** All custom rules of the owner, oldest first. */
  listRules(): Promise<CustomRule[]>
  createRule(input: CreateCustomRuleRequest): Promise<CustomRule>
  /** Partial update; `note: null` clears the note. `not_found` when unknown. */
  updateRule(id: string, patch: UpdateCustomRuleRequest): Promise<CustomRule>
  deleteRule(id: string): Promise<void>
  /** Items handed off to the owner in one session, oldest first. */
  listSessionHandoffs(sessionID: string): Promise<SessionHandoff[]>
  /** Marks one handoff handled (the only mark the host accepts). */
  markHandoffHandled(sessionID: string, handoffID: string): Promise<void>
  /** Grouped multi-source search; only `input.sources` are queried. */
  search(input: SearchInput): Promise<SearchOutcome>
  /**
   * Last reported token usage of a session and whether a run is active. One
   * host read, so a compaction decision cannot race two separate calls.
   */
  sessionContext(sessionID: string): Promise<SessionContext>
  /**
   * Requests compaction. Throws `conflict` while streaming or already pending,
   * and `not_found` for an unknown session. `waitMs` diverges by adapter (see
   * `CompactOptions`): Hans drops it, fake/live wait for the terminal event.
   */
  compact(sessionID: string, options?: CompactOptions): Promise<CompactionOutcome>
  /** Schedules of one session; the host API requires a session id. */
  listSchedules(sessionID: string): Promise<Schedule[]>
  createSchedule(input: CreateScheduleInput): Promise<Schedule>
  pauseSchedule(id: string): Promise<Schedule>
  resumeSchedule(id: string): Promise<Schedule>
  deleteSchedule(id: string): Promise<void>
  /**
   * Recorded runs of one schedule, newest first. `limit` defaults to 20 and
   * is clamped by the adapter (Hans caps at 100). Throws `unsupported` on
   * hosts that keep no run history and `not_found` for an unknown schedule.
   * Precedence diverges: live answers `unsupported` without checking the
   * schedule exists, while fake/hans answer `not_found` first.
   */
  listAutomationRuns(scheduleID: string, limit?: number): Promise<AutomationRun[]>
  /** Running and finished shell, subagent and image jobs, flat. */
  listJobs(): Promise<BackgroundJob[]>
  /** Git worktrees of the workspace project; the host needs a project id. */
  listWorktrees(): Promise<WorktreeInfo[]>
  /** Creates a worktree for a task; `branch` is required, `from`/`name` optional. */
  createWorktree(input: CreateWorktreeRequest): Promise<WorktreeInfo>
  /**
   * Removes one worktree. A tree with uncommitted changes is refused with a
   * `WorktreeDirtyError` unless `force` is set; the adapter never forces.
   */
  removeWorktree(directory: string, force: boolean): Promise<void>
  subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope>
}

export type { CreateScheduleInput } from "./schedule-input"
export { isFakeScenario, resolveScenario } from "./scenarios"
export { FakeBackend } from "./fake"
export type { FakeBackendOptions, RecordedPrompt } from "./fake"
export type { CompactionRecord } from "./fake-compaction"
export { FakeHostSwitch } from "./fake-host"
export { LiveBackend } from "./live"
export type { LiveBackendOptions } from "./live"
export { HansBackend } from "./hans"
export type { HansBackendOptions } from "./hans"

/**
 * The `@opencode/client` range this BFF builds against: the major is pinned,
 * while minor and patch releases are adopted through a dependency PR that runs
 * the full CI. The lockfile decides the installed version. Keep this aligned
 * with `package.json`; `test/supported-major.test.ts` checks both.
 */
export const OPENCODE_CLIENT_RANGE = "^2.3.0"

const OPENCODE_CLIENT_RANGE_RE = /^\^(\d+)\.(\d+)\.(\d+)$/

/** The one `@opencode/client` major this BFF supports. Derived from the range. */
export const SUPPORTED_OPENCODE_MAJOR = Number(
  OPENCODE_CLIENT_RANGE_RE.exec(OPENCODE_CLIENT_RANGE)?.[1],
)

/** The `expectedVersion` value the API reports: the major as a string, e.g. "2". */
export const SUPPORTED_OPENCODE_MAJOR_LABEL = String(SUPPORTED_OPENCODE_MAJOR)

const VERSION_RE = /^(\d+)\.(\d+)\.(\d+)/

/**
 * Whether an upstream version is on the supported major. The Code surface
 * warns on a major skew only: a 2.4.0 host next to a 2.3.0 client is healthy.
 */
export function matchesSupportedMajor(version: string): boolean {
  const major = VERSION_RE.exec(version)?.[1]
  return major !== undefined && Number(major) === SUPPORTED_OPENCODE_MAJOR
}
