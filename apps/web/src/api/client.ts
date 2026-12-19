import { companionEndpoints } from "./companions"
import { googleEndpoints } from "./google"
import { mcpAppEndpoints } from "./mcpApps"
import { policyEndpoints } from "./policy"
import { providerEndpoints } from "./providers"
import { worktreeEndpoints } from "./worktrees"
import { taskEndpoints } from "./tasks"
import { DELETE_ALL_DATA_CONFIRM } from "@openchat/contracts"
import type {
  AccountListResponse,
  AccountRole,
  AccountUpdateResponse,
  AppsResponse,
  ArtifactResponse,
  ChatFileInfo,
  ChatFilesResponse,
  CodeStatusResponse,
  CodeTicketResponse,
  CreateSessionRequest,
  DeleteAllDataResponse,
  FallbackStatusResponse,
  FormAnswer,
  PushPreferences,
  PushPublicKeyResponse,
  PushSubscriptionInput,
  FormRequest,
  InboxEntry,
  InfoResponse,
  LoginResponse,
  Message,
  AgentInfo,
  ModelInfo,
  PermissionDecision,
  PermissionRequest,
  PromptRequest,
  PromptResponse,
  McpServerEvents,
  SearchResponse,
  SearchSource,
  SessionInfo,
  TranscriptionResponse,
} from "@openchat/contracts"

export { ApiError } from "./transport"
import { request, requestBlob } from "./transport"

/**
 * The BFF returns bare arrays for list endpoints. Accepting a wrapped key as
 * well keeps the client working while the server surface settles.
 */
function unwrapList<T>(value: unknown, key: string): T[] {
  if (Array.isArray(value)) return value as T[]
  if (value !== null && typeof value === "object") {
    const candidate = (value as Record<string, unknown>)[key]
    if (Array.isArray(candidate)) return candidate as T[]
  }
  return []
}

const sessionPath = (sessionID: string) => `/api/sessions/${encodeURIComponent(sessionID)}`

/** Server names come from the host, so they are encoded like any path segment. */
const appPath = (name: string) => `/api/apps/${encodeURIComponent(name)}`

const artifactPath = (id: string) => `/api/artifacts/${encodeURIComponent(id)}`

export const api = {
  ...companionEndpoints(request),
  ...googleEndpoints(request),
  ...providerEndpoints(request),
  ...worktreeEndpoints(request),
  ...mcpAppEndpoints(request),
  ...policyEndpoints(request),
  ...taskEndpoints(request),

  me(): Promise<LoginResponse> {
    return request<LoginResponse>("/api/auth/me")
  },

  login(user: string, password: string): Promise<LoginResponse> {
    return request<LoginResponse>("/api/auth/login", {
      method: "POST",
      body: JSON.stringify({ user, password }),
    })
  },

  logout(): Promise<void> {
    return request<void>("/api/auth/logout", { method: "POST" })
  },

  /** Account administration (#94): readable by admins and super-admins. */
  accounts(): Promise<AccountListResponse> {
    return request<AccountListResponse>("/api/accounts")
  },

  /** Super-admin only; the last super-admin can never be demoted. */
  setAccountRole(id: string, role: AccountRole): Promise<AccountUpdateResponse> {
    return request<AccountUpdateResponse>(`/api/accounts/${encodeURIComponent(id)}/role`, {
      method: "PATCH",
      body: JSON.stringify({ role }),
    })
  },

  /** Disables or re-enables one account; its live cookies die immediately. */
  setAccountDisabled(id: string, disabled: boolean): Promise<AccountUpdateResponse> {
    return request<AccountUpdateResponse>(`/api/accounts/${encodeURIComponent(id)}/disabled`, {
      method: "PATCH",
      body: JSON.stringify({ disabled }),
    })
  },

  /** Destructive owner action (#109); a 207 carries the per-area outcome. */
  deleteAllData(): Promise<DeleteAllDataResponse> {
    const body = JSON.stringify({ confirm: DELETE_ALL_DATA_CONFIRM })
    return request<DeleteAllDataResponse>("/api/data/delete", { method: "POST", body })
  },

  info(): Promise<InfoResponse> {
    return request<InfoResponse>("/api/info")
  },

  /** The enforced fallback chain, paid-turn cap and today's counters. */
  fallback(): Promise<FallbackStatusResponse> {
    return request<FallbackStatusResponse>("/api/fallback")
  },

  /**
   * VAPID public key for `pushManager.subscribe`. Empty means the host has no
   * VAPID configuration; the settings page then explains push is unavailable.
   */
  vapidPublicKey(): Promise<PushPublicKeyResponse> {
    return request<PushPublicKeyResponse>("/api/push/vapid-public-key")
  },

  /** Registers one device subscription; repeated endpoints are deduped server-side. */
  subscribePush(subscription: PushSubscriptionInput): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/api/push/subscriptions", {
      method: "POST",
      body: JSON.stringify(subscription),
    })
  },

  /** Removes one device subscription by its endpoint. */
  unsubscribePush(endpoint: string): Promise<{ ok: boolean }> {
    return request<{ ok: boolean }>("/api/push/subscriptions", {
      method: "DELETE",
      body: JSON.stringify({ endpoint }),
    })
  },

  /** Master and category preferences, stored server-side per authenticated user. */
  pushPreferences(): Promise<PushPreferences> {
    return request<PushPreferences>("/api/push/preferences")
  },

  setPushPreferences(preferences: PushPreferences): Promise<PushPreferences> {
    return request<PushPreferences>("/api/push/preferences", {
      method: "PUT",
      body: JSON.stringify(preferences),
    })
  },

  /** Chat model catalogue; an empty list means the picker stays hidden. */
  async models(): Promise<ModelInfo[]> {
    const body = await request<unknown>("/api/models")
    return unwrapList<ModelInfo>(body, "models")
  },

  /** Agent catalogue; an empty list means the picker stays hidden. */
  async agents(): Promise<AgentInfo[]> {
    const body = await request<unknown>("/api/agents")
    return unwrapList<AgentInfo>(body, "agents")
  },

  /**
   * Mints a single-use Code-host entry URL. `next` is a path on the Code host;
   * the BFF sanitises it and the Code host validates it again.
   */
  codeTicket(next: string): Promise<CodeTicketResponse> {
    const params = new URLSearchParams({ next })
    return request<CodeTicketResponse>(`/api/code/ticket?${params.toString()}`)
  },

  codeStatus(): Promise<CodeStatusResponse> {
    return request<CodeStatusResponse>("/api/code/status")
  },

  /** The workspace's MCP servers and skills, plus the capability flag. */
  apps(): Promise<AppsResponse> {
    return request<AppsResponse>("/api/apps")
  },

  /** Push-event types one server offers; listing starts no monitoring. */
  listServerEvents(name: string): Promise<McpServerEvents> {
    return request<McpServerEvents>(`${appPath(name)}/events`)
  },

  /** Asks the host to connect a server; the BFF replies with 204 and no body. */
  connectApp(name: string): Promise<void> {
    return request<void>(`${appPath(name)}/connect`, {
      method: "POST",
      body: JSON.stringify({}),
    })
  },

  /** Asks the host to disconnect a server; the BFF replies with 204 and no body. */
  disconnectApp(name: string): Promise<void> {
    return request<void>(`${appPath(name)}/disconnect`, {
      method: "POST",
      body: JSON.stringify({}),
    })
  },

  /** Newest-first artifact metadata with a URL signed by the BFF at this read. */
  async artifacts(): Promise<ArtifactResponse[]> {
    const body = await request<unknown>("/api/artifacts")
    return unwrapList<ArtifactResponse>(body, "artifacts")
  },

  /** One artifact plus a freshly minted signed URL; never built client-side. */
  artifact(id: string): Promise<ArtifactResponse> {
    return request<ArtifactResponse>(artifactPath(id))
  },

  /** The exact stored document, through the BFF rather than the host URL. */
  artifactDownload(id: string): Promise<Blob> {
    return requestBlob(`${artifactPath(id)}/download`)
  },

  /** One chat's working files plus the current quota fill levels. */
  chatFiles(sessionID: string): Promise<ChatFilesResponse> {
    return request<ChatFilesResponse>(`${sessionPath(sessionID)}/files`)
  },

  /**
   * Same-origin URL for a chat file. The BFF answers with an attachment, so a
   * plain link downloads the bytes without a script-built blob.
   */
  chatFileDownloadUrl(sessionID: string, name: string): string {
    return `${sessionPath(sessionID)}/files/${encodeURIComponent(name)}`
  },

  /**
   * Raw file bytes for one chat. The name travels in the query and the BFF
   * sniffs the body, so the browser's `File.type` is never trusted or sent.
   */
  uploadChatFile(sessionID: string, name: string, bytes: Blob): Promise<ChatFileInfo> {
    const params = new URLSearchParams({ name })
    return request<ChatFileInfo>(`${sessionPath(sessionID)}/files?${params.toString()}`, {
      method: "POST",
      body: bytes,
      headers: { "content-type": "application/octet-stream" },
    })
  },

  deleteChatFile(sessionID: string, name: string): Promise<void> {
    return request<void>(`${sessionPath(sessionID)}/files/${encodeURIComponent(name)}`, {
      method: "DELETE",
      // The BFF requires a JSON content type on state-changing requests.
      body: JSON.stringify({}),
    })
  },

  async listSessions(): Promise<SessionInfo[]> {
    const body = await request<unknown>("/api/sessions")
    return unwrapList<SessionInfo>(body, "sessions")
  },

  createSession(input: CreateSessionRequest = {}): Promise<SessionInfo> {
    return request<SessionInfo>("/api/sessions", {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  /** Renames one chat; the BFF answers the refreshed row. */
  renameSession(sessionID: string, title: string): Promise<SessionInfo> {
    return request<SessionInfo>(sessionPath(sessionID), {
      method: "PATCH",
      body: JSON.stringify({ title }),
    })
  },

  /**
   * Pins/unpins or archives/unarchives one chat. Flags only: the BFF rejects a
   * body mixing `title` with flags, and answers the refreshed row.
   */
  setSessionFlags(
    sessionID: string,
    flags: { pinned?: boolean; archived?: boolean },
  ): Promise<SessionInfo> {
    return request<SessionInfo>(sessionPath(sessionID), {
      method: "PATCH",
      body: JSON.stringify(flags),
    })
  },

  /** Deletes one chat; the BFF answers `{ ok: true }`. */
  deleteSession(sessionID: string): Promise<void> {
    return request<void>(sessionPath(sessionID), {
      method: "DELETE",
      // The BFF requires a JSON content type on state-changing requests.
      body: JSON.stringify({}),
    })
  },

  async listMessages(sessionID: string): Promise<Message[]> {
    const body = await request<unknown>(`${sessionPath(sessionID)}/messages`)
    return unwrapList<Message>(body, "messages")
  },

  /**
   * Forks a chat before one message. The BFF answers the new `SessionInfo`,
   * marked `branchOf`/`branchBefore`; the original chat is untouched.
   */
  forkSession(sessionID: string, messageID: string): Promise<SessionInfo> {
    return request<SessionInfo>(`${sessionPath(sessionID)}/fork`, {
      method: "POST",
      body: JSON.stringify({ messageID }),
    })
  },

  /** Pending turns of a session; a reload restores the queued markers. */
  async listInbox(sessionID: string): Promise<InboxEntry[]> {
    const body = await request<unknown>(`${sessionPath(sessionID)}/inbox`)
    return unwrapList<InboxEntry>(body, "entries")
  },

  /** Drops one pending turn by the message id the prompt response returned. */
  cancelQueued(sessionID: string, messageID: string): Promise<void> {
    return request<void>(`${sessionPath(sessionID)}/inbox/${encodeURIComponent(messageID)}`, {
      method: "DELETE",
      // The BFF requires a JSON content type on state-changing requests.
      body: JSON.stringify({}),
    })
  },

  /** One grouped query; `sources` limits what the BFF is allowed to query. */
  search(input: {
    query: string
    sources: readonly SearchSource[]
    limit?: number
    signal?: AbortSignal
  }): Promise<SearchResponse> {
    const params = new URLSearchParams({ q: input.query, sources: input.sources.join(",") })
    if (input.limit !== undefined) params.set("limit", String(input.limit))
    return request<SearchResponse>(`/api/search?${params.toString()}`, {
      signal: input.signal,
    })
  },

  prompt(sessionID: string, input: PromptRequest): Promise<PromptResponse> {
    return request<PromptResponse>(`${sessionPath(sessionID)}/prompt`, {
      method: "POST",
      body: JSON.stringify(input),
    })
  },

  /** Outstanding tool approvals of one session. */
  async listPermissions(sessionID: string): Promise<PermissionRequest[]> {
    const body = await request<unknown>(`${sessionPath(sessionID)}/permissions`)
    return unwrapList<PermissionRequest>(body, "requests")
  },

  replyPermission(
    sessionID: string,
    requestID: string,
    decision: PermissionDecision,
  ): Promise<void> {
    return request<void>(
      `${sessionPath(sessionID)}/permissions/${encodeURIComponent(requestID)}`,
      { method: "POST", body: JSON.stringify({ decision }) },
    )
  },

  /** Open question forms of one session. */
  async listForms(sessionID: string): Promise<FormRequest[]> {
    const body = await request<unknown>(`${sessionPath(sessionID)}/forms`)
    return unwrapList<FormRequest>(body, "forms")
  },

  /** Answers one form; a closed or unknown form answers 404/409. */
  replyForm(sessionID: string, formID: string, answer: FormAnswer): Promise<void> {
    return request<void>(
      `${sessionPath(sessionID)}/forms/${encodeURIComponent(formID)}`,
      { method: "POST", body: JSON.stringify({ answer }) },
    )
  },

  interrupt(sessionID: string): Promise<void> {
    return request<void>(`${sessionPath(sessionID)}/interrupt`, {
      method: "POST",
      // The BFF requires a JSON content type on state-changing requests.
      body: JSON.stringify({}),
    })
  },

  /** Asks the host to compact this session; the transcript follows the events. */
  compact(sessionID: string): Promise<{ ok: true; status: string }> {
    // A fresh key per click: a double submit or a retry of the same click must
    // not pay for a second summary. The host requires the `msg_` prefix.
    const id = `msg_compact_${crypto.randomUUID().replaceAll("-", "")}`
    return request<{ ok: true; status: string }>(`${sessionPath(sessionID)}/compact`, {
      method: "POST",
      body: JSON.stringify({ id }),
    })
  },

  /**
   * Sends one recording to the BFF. The body is the raw audio blob; the BFF
   * accepts the base MIME type (`audio/webm`, `audio/mp4`, `audio/ogg`) and
   * rejects anything else with `415 unsupported_media_type`.
   */
  transcribe(audio: Blob, options: { language?: string } = {}): Promise<TranscriptionResponse> {
    const query = options.language ? `?language=${encodeURIComponent(options.language)}` : ""
    const mime = audio.type.split(";")[0]?.trim() || "application/octet-stream"
    return request<TranscriptionResponse>(`/api/transcribe${query}`, {
      method: "POST",
      body: audio,
      headers: { "content-type": mime },
    })
  },
}
