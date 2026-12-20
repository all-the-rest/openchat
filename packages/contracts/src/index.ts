import type { AppsSurfaceInfo } from "./apps"
import type { ArtifactsSurfaceInfo } from "./artifacts"
import type { PromptNotice } from "./compaction"

export * from "./apps"
export * from "./artifacts"
export * from "./compaction"
export * from "./companion"
export * from "./deletion"
export * from "./documents"
export * from "./files"
export * from "./forms"
export * from "./google"
export * from "./memory"
export * from "./model-choice"
export * from "./artifacts/caps"
export * from "./permissions"
export * from "./pet"
export * from "./push"
export * from "./policy"
export * from "./providers"
export * from "./sessions"
export * from "./share"
export * from "./stt-model"
export * from "./transcript"
export * from "./tasks"
export * from "./turn-policy"
export * from "./worktrees"

/** Lifecycle of a model as reported by the OpenCode host. */
export type ModelStatus = "active" | "alpha" | "beta" | "deprecated"

/** Capabilities the picker shows as badges; all three are optional per model. */
export interface ModelCapabilities {
  tools: boolean
  reasoning: boolean
  image: boolean
}

export interface ModelInfo {
  id: string
  name: string
  providerID: string
  /** Display name of the provider, used to group the picker. */
  providerName: string
  /** Named variants of this model; empty when it has none. */
  variants: string[]
  /** Input context window in tokens; 0 when the host does not report one. */
  contextLimit: number
  capabilities: ModelCapabilities
  status: ModelStatus
  /** True for the host's default chat model; at most one entry carries it. */
  default?: boolean
}

export interface AgentInfo {
  id: string
  name: string
  description?: string
}

export interface ServerInfo {
  version: string
  mode: "fake" | "live" | "hans"
  workspace: string
}

/**
 * State of the OpenCode host behind the BFF, not of the BFF itself: the BFF
 * answering at all proves that it is up, so only the host can be down.
 *
 * `reachable` is false when every host call failed. A host that answered one
 * call is up, so a partial failure keeps `reachable: true` and reports the
 * failed fragments as empty (`server: null`, `models: []`, `agents: []`).
 */
export interface HostStatus {
  reachable: boolean
}

export interface InfoResponse {
  host: HostStatus
  /** `null` when the host did not answer its info call. */
  server: ServerInfo | null
  models: ModelInfo[]
  agents: AgentInfo[]
  scenario: string
  dictation: DictationInfo
  code: CodeSurfaceInfo
  apps: AppsSurfaceInfo
  artifacts: ArtifactsSurfaceInfo
}

/**
 * Code surface availability, delivered with `/api/info` so the client can
 * hide the switch without a second request.
 */
export interface CodeSurfaceInfo {
  /** False when the deployment offers chat only; the UI must hide every entry. */
  offered: boolean
  /** False when the deployment has no Code host; the UI must hide the switch. */
  configured: boolean
  /**
   * The supported `@opencode/client` major as a string, e.g. `"2"`. Any host on
   * `2.x.y` matches; a `3.x` host does not.
   */
  expectedVersion: string
}

/** Result of `GET /api/code/ticket`: a single-use entry URL. */
export interface CodeTicketResponse {
  /** Absolute Code-host URL with the single-use ticket and the `next` path. */
  url: string
}

/** Result of `GET /api/code/status`: reachability and version match. */
export interface CodeStatusResponse {
  configured: boolean
  /** Whether the Code host answered its `/__health` probe. */
  reachable: boolean
  /** The Code host's upstream version, when reachable. */
  version?: string
  /** The supported `@opencode/client` major, e.g. `"2"`. */
  expectedVersion: string
  /** True when `version` is on `expectedVersion`'s major; false when unreachable. */
  matches: boolean
}

/** Path availability: local is true only when every pinned file exists. */
export interface LocalDictationInfo {
  available: boolean
  model: string
}
export interface ServerDictationInfo {
  available: boolean
}
/** Dictation limits; `enabled` still means "microphone usable". */
export interface DictationInfo {
  enabled: boolean
  maxSeconds: number
  maxBytes: number
  /** Absent on older BFFs; the client then uses the server path. */
  local?: LocalDictationInfo
  server?: ServerDictationInfo
}

/**
 * Result of one `POST /api/transcribe` call.
 */
export interface TranscriptionResponse {
  text: string
  durationMs: number
}

/** Sources `/api/search` can group by. */
export const SEARCH_SOURCES = ["chats", "workspace", "web", "apps"] as const
export type SearchSource = (typeof SEARCH_SOURCES)[number]

/** One search hit. Fields are set by the source that produced it. */
export interface SearchHit {
  source: SearchSource
  /** Stable within the source; used as the React key. */
  id: string
  title: string
  snippet?: string
  /** `chats`: the session and, when the match is in a message, that message. */
  sessionID?: string
  messageID?: string
  /** `chats`: true when the matched session is archived (MV-04 search marker). */
  archived?: boolean
  /** `workspace`: path relative to the workspace root. */
  path?: string
  /** `web`: citation and the provider that answered. */
  url?: string
  provider?: string
  published?: number
  /** `apps`: MCP server, tool or skill and its status. */
  app?: string
  /** `tool` is reserved: the pinned client cannot list a server's tools. */
  appKind?: "server" | "tool" | "skill"
  status?: string
}

/** `disabled`: not configured on the host, so it was not queried. */
export type SearchGroupState = "ok" | "failed" | "disabled"

export interface SearchGroup {
  source: SearchSource
  state: SearchGroupState
  /** Number of hits in this response; never more than the request limit. */
  total: number
  hits: SearchHit[]
}

export interface SearchResponse {
  query: string
  /** Sources this deployment can query; the client renders its toggles from it. */
  available: SearchSource[]
  groups: SearchGroup[]
}

export type AuthMode = "session" | "basic" | "header"

export interface LoginResponse {
  /** Visible identity: the account email in session/header mode, the env user in basic mode. */
  user: string
  /**
   * Display metadata only (header mode): the Authentik username or email.
   * The UI may show it, but nothing keys an account or a storage scope on it.
   */
  displayName?: string
  /**
   * The account's role (#94). Absent in Basic mode, where the single
   * environment credential has no account. The UI uses it only to decide what
   * to offer; the BFF enforces every permission.
   */
  role?: AccountRole
  /**
   * Present on `/api/auth/me` in header mode so the SPA knows to hide the
   * password form and to reload `/` on a denial instead of showing /login.
   */
  authMode?: AuthMode
}

/** Header-mode sign-out: the SPA navigates to this Authentik end-session URL. */
export interface LogoutResponse {
  url: string
}

/** Role of an account in session mode (#94). */
export type AccountRole = "super-admin" | "admin" | "user"

/**
 * One account row of the administration surface (#94). The password digest
 * and the session epoch are never part of it.
 */
export interface AccountSummary {
  id: string
  email: string
  role: AccountRole
  /** ISO timestamp while disabled, null while active. */
  disabledAt: string | null
  createdAt: string
}

export interface AccountListResponse {
  accounts: AccountSummary[]
}

/** Answer of a role or disabled change: only the changed fields. */
export interface AccountUpdateResponse {
  id?: string
  role?: AccountRole
  disabled?: boolean
}

/**
 * Result of `POST /api/accounts/invites`. The raw token is returned exactly
 * once; the BFF persists only its hash. Callers build the invite URL from it.
 */
export interface InviteCreateResponse {
  token: string
  expiresAt: string
}

/** Body of `POST /api/auth/invite/accept` (a public, one-time action). */
export interface InviteAcceptRequest {
  token: string
  email: string
  password: string
}

export interface PromptResponse {
  ok: true
  messageID: string
  /** True when the prompt was accepted into the queue of a running session. */
  queued?: boolean
  /**
   * Synthetic notices about what happened before the prompt was admitted.
   * They are stable keys, so the client renders them through i18n.
   */
  notices?: PromptNotice[]
}

export interface PromptRequest {
  text: string
  /** `queue` accepts the prompt while a run is active instead of rejecting it. */
  delivery?: "queue"
  /** Persisted model id; forwarded to the host when present. */
  model?: string
  /** Persisted variant of that model; forwarded only when the model still offers it. */
  variant?: string
  /** Persisted agent id; forwarded to the host when present. */
  agent?: string
}

/** Kind of a pending turn, mirroring the OpenCode inbox entry types. */
export type InboxEntryKind = "user" | "synthetic" | "compaction" | "move"

/**
 * One pending turn in a session's queue. `id` is the message id the prompt
 * response returned; cancel targets exactly that id.
 */
export interface InboxEntry {
  id: string
  sessionID: string
  kind: InboxEntryKind
  /** Prompt text for user and synthetic entries; empty for other kinds. */
  text: string
  delivery: "steer" | "queue"
  created: number
}

export interface InboxResponse {
  entries: InboxEntry[]
}

export interface CreateSessionRequest {
  title?: string
  /** Per-browser default applied when the session is created. */
  model?: string
  agent?: string
}

export * from "./events"
