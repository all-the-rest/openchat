import { OpenCode } from "@opencode/client"
import type {
  AgentInfo,
  EventEnvelope,
  FormAnswer,
  FormRequest,
  InboxEntry,
  Message,
  ModelInfo,
  PermissionDecision,
  PermissionRequest,
  ServerInfo,
  SessionInfo,
} from "@openchat/contracts"
import type { OpenCodeClient, V2Event } from "@opencode/client"
import type {
  AppsSnapshot,
  ChatBackend,
  CompactOptions,
  CreateSessionInput,
  PromptInput,
  PromptResult,
  SearchInput,
  SearchOutcome,
  SessionFlags,
} from "./index"
import type { CompactionOutcome, SessionContext } from "@openchat/contracts"
import { EventQueue } from "./events"
import { BackendError } from "./errors"
import { compactOnHost, sessionContextOnHost } from "./live-compaction"
import { listHostForms, replyHostForm } from "./live-forms"
import { liveAppAction, liveApps } from "./live-apps"
import { applyCompletion, mapHostModel } from "./live-model"
import type { HostModelInfo, ModelHostInfo } from "./live-model"
import { normalizePermissionRequest, replyHostPermission } from "./live-permissions"
import { createToolEventState, normalizeEvent } from "./live-events"
import { liveSearch } from "./live-search"
import { LiveWorktreeApi } from "./live-worktrees"
import { normalizeMessage, normalizeSession } from "./live-normalize"
import { requireSession } from "./live-session-read"
import { setSessionFlagsOnHost } from "./live-session-flags"

// The normalizers stay importable from this module; the BFF only needs the
// adapter, but tests exercise them next to it.
export { createToolEventState, normalizeEvent } from "./live-events"
export type { ToolEventState } from "./live-events"
export { normalizeMessage, normalizeSession } from "./live-normalize"

export interface LiveBackendOptions {
  baseUrl: string
  username?: string
  password: string
  workspace: string
  /** Injected client for tests; production builds one from `baseUrl`. */
  client?: OpenCodeClient
}

/**
 * Minimal base64 encoder. Node has `btoa`, but credentials may contain
 * non-Latin-1 characters, so encode UTF-8 first.
 */
function base64(value: string): string {
  let binary = ""
  for (const byte of new TextEncoder().encode(value)) binary += String.fromCharCode(byte)
  return btoa(binary)
}

/**
 * Adapter for an OpenCode server that already runs at `OPENCODE_URL`; this
 * adapter never starts one itself. It typechecks against
 * `@opencode/client@2.3.0`; there is no live test in CI.
 */
export class LiveBackend extends LiveWorktreeApi implements ChatBackend {
  private readonly workspace: string
  /** Per-subscriber normalizer state is created in `subscribe`. */
  private readonly subscribers = new Set<EventQueue<V2Event>>()
  private upstream?: AsyncIterator<V2Event>
  /** modelID → host ref data, warmed by `listModels` (the BFF's info call). */
  private modelHostInfo?: ModelHostInfo

  constructor(options: LiveBackendOptions) {
    let client: OpenCodeClient
    if (options.client) {
      client = options.client
    } else {
      const credentials = base64(`${options.username ?? "opencode"}:${options.password}`)
      client = OpenCode.make({
        baseUrl: options.baseUrl,
        headers: { authorization: `Basic ${credentials}` },
      })
    }
    super(client, options.workspace)
    this.workspace = options.workspace
  }

  async info(): Promise<ServerInfo> {
    const info = await this.client.server.info()
    return { version: info.version, mode: "live", workspace: this.workspace }
  }

  async listSessions(): Promise<SessionInfo[]> {
    const response = await this.client.session.list({ directory: this.workspace })
    return response.data.map((session) => normalizeSession(session, this.workspace))
  }

  async createSession(input: CreateSessionInput): Promise<SessionInfo> {
    let model: { id: string; providerID: string } | null = null
    if (input.model) {
      if (!this.modelHostInfo) await this.listModels()
      const info = this.modelHostInfo?.get(input.model)
      // An unknown choice is ignored like in `applyCompletion`: the host keeps
      // its own default instead of failing the new chat.
      if (info) model = { id: input.model, providerID: info.providerID }
    }
    const session = await this.client.session.create({
      location: { directory: input.directory },
      title: input.title ?? null,
      model,
      agent: input.agent ?? null,
    })
    return normalizeSession(session, input.directory)
  }

  async putInstruction(sessionID: string, key: string, value: string): Promise<void> {
    try {
      await this.client.experimental.session.instructions.entry.put({ sessionID, key, value })
    } catch {
      throw new BackendError("unavailable", "The host did not accept the instruction entry")
    }
  }

  async renameSession(sessionID: string, title: string): Promise<SessionInfo> {
    // `session.update` reports a miss generically, so a pre-read separates an
    // unknown chat (404) from a failed read or write (unavailable).
    await requireSession(this.client, sessionID)
    try {
      await this.client.session.update({ sessionID, title })
      return normalizeSession(await this.client.session.get({ sessionID }), this.workspace)
    } catch {
      throw new BackendError("unavailable", "The host did not rename the chat")
    }
  }

  async setSessionFlags(sessionID: string, flags: SessionFlags): Promise<SessionInfo> {
    return setSessionFlagsOnHost(this.client, this.workspace, sessionID, flags)
  }

  async deleteSession(sessionID: string): Promise<void> {
    await requireSession(this.client, sessionID)
    try {
      await this.client.session.remove({ sessionID })
    } catch {
      throw new BackendError("unavailable", "The host did not delete the chat")
    }
  }

  async listMessages(sessionID: string): Promise<Message[]> {
    const response = await this.client.message.list({ sessionID })
    const messages: Message[] = []
    for (const entry of response.data) {
      const message = normalizeMessage(entry, sessionID)
      if (!message) continue
      messages.push(message)
    }
    return messages
  }

  async forkSession(sessionID: string, beforeMessageID: string): Promise<SessionInfo> {
    // `before` is the host's exclusive boundary: the fork keeps every message
    // older than this id. The host copies the fork marker onto the new session.
    const session = await this.client.session.fork({ sessionID, before: beforeMessageID })
    return normalizeSession(session, this.workspace)
  }

  async prompt(sessionID: string, input: PromptInput): Promise<PromptResult> {
    await applyCompletion(
      this.client,
      sessionID,
      {
        model: input.model,
        variant: input.variant,
        agent: input.agent,
        modelRef: input.modelRef,
      },
      async () => {
        if (!this.modelHostInfo) await this.listModels()
        return this.modelHostInfo ?? new Map()
      },
    )
    const entry = await this.client.session.prompt({
      sessionID,
      text: input.text,
      id: input.id ?? null,
      // `@opencode/client@2.3.0` accepts `delivery: "steer" | "queue"` on
      // `session.prompt`; the queue intent is forwarded as-is.
      delivery: input.delivery === "queue" ? "queue" : null,
    })
    if (input.delivery !== "queue") return { messageID: entry.id }

    // The response itself does not say whether the prompt was deferred. The
    // inbox holds pending turns (spec 03), so an entry that is still listed
    // directly after acceptance was queued. A failure of this read-only probe
    // must not fail the successful prompt: leave `queued` undefined instead of
    // inventing an answer.
    try {
      const pending = await this.client.session.inbox.list({ sessionID })
      return {
        messageID: entry.id,
        queued: pending.some((item) => item.id === entry.id) ? true : undefined,
      }
    } catch {
      return { messageID: entry.id }
    }
  }

  async interrupt(sessionID: string): Promise<void> {
    await this.client.session.interrupt({ sessionID })
  }

  async listInbox(sessionID: string): Promise<InboxEntry[]> {
    const entries = await this.client.session.inbox.list({ sessionID })
    return entries.map((entry) => ({
      id: entry.id,
      sessionID: entry.sessionID,
      kind: entry.type,
      text:
        entry.type === "user" || entry.type === "synthetic" ? entry.payload.text : "",
      delivery: entry.delivery,
      created: entry.time.created,
    }))
  }

  async cancelQueued(sessionID: string, messageID: string): Promise<void> {
    // `inbox.cancel` reports failures generically; a pre-read distinguishes an
    // unknown entry (404 in the BFF) from a transient client error.
    const entries = await this.client.session.inbox.list({ sessionID })
    if (!entries.some((entry) => entry.id === messageID)) {
      throw new BackendError("not_found", `Unknown queued message: ${messageID}`)
    }
    await this.client.session.inbox.cancel({ sessionID, inboxID: messageID })
  }

  async listModels(): Promise<ModelInfo[]> {
    const [response, providerNames] = await Promise.all([
      this.client.model.list({ types: ["chat"] }),
      this.providerNames(),
    ])
    this.modelHostInfo = new Map(
      response.data.map((model) => [
        model.modelID,
        { providerID: model.providerID, variants: model.variants?.map((v) => v.id) ?? [] },
      ]),
    )
    // The default probe decides which chip the fill indicator may use before
    // the browser has made a choice. A host that cannot answer it keeps every
    // entry unmarked instead of failing the catalogue.
    let defaultID: string | undefined
    if (typeof this.client.model.default === "function") {
      try {
        defaultID = (await this.client.model.default()).data?.modelID
      } catch {
        defaultID = undefined
      }
    }
    return response.data.map((model) => {
      const info = mapHostModel(
        model as HostModelInfo,
        providerNames.get(model.providerID) ?? model.providerID,
      )
      if (model.modelID === defaultID) info.default = true
      return info
    })
  }

  async listAgents(): Promise<AgentInfo[]> {
    const response = await this.client.agent.list()
    return response.data.map((agent) => ({
      id: agent.id,
      name: agent.name,
      description: agent.description,
    }))
  }

  async listPermissions(sessionID: string): Promise<PermissionRequest[]> {
    const entries = await this.client.permission.list({ sessionID })
    // Malformed host rows normalize to null and are dropped, never fatal.
    return entries.map(normalizePermissionRequest).filter((row): row is PermissionRequest => row !== null)
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: PermissionDecision,
  ): Promise<void> {
    await replyHostPermission(this.client, sessionID, requestID, decision)
  }

  async listForms(sessionID: string): Promise<FormRequest[]> {
    return listHostForms(this.client, sessionID)
  }

  async replyForm(sessionID: string, formID: string, answer: FormAnswer): Promise<void> {
    await replyHostForm(this.client, sessionID, formID, answer)
  }

  async listApps(): Promise<AppsSnapshot> {
    return liveApps(this.client, this.workspace)
  }

  async connectApp(name: string): Promise<void> {
    await liveAppAction(this.client, this.workspace, "connect", name)
  }

  async disconnectApp(name: string): Promise<void> {
    await liveAppAction(this.client, this.workspace, "disconnect", name)
  }

  async search(input: SearchInput): Promise<SearchOutcome> {
    return liveSearch(this.client, this.workspace, input)
  }

  async sessionContext(sessionID: string): Promise<SessionContext> {
    return sessionContextOnHost(this.client, sessionID)
  }

  async compact(sessionID: string, options?: CompactOptions): Promise<CompactionOutcome> {
    return compactOnHost(
      this.client,
      (signal) => this.subscribe(signal),
      sessionID,
      options,
    )
  }

  async *subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
    const queue = new EventQueue<V2Event>()
    // Tool names/inputs and the idle message id are stream state; each browser
    // gets its own map so a second subscriber cannot consume the first one's
    // entries.
    const state = createToolEventState()
    const remove = () => {
      if (!this.subscribers.delete(queue)) return
      queue.close()
      if (this.subscribers.size === 0) this.stopUpstream()
    }

    if (signal?.aborted) return
    this.subscribers.add(queue)
    this.ensureUpstream()
    signal?.addEventListener("abort", remove, { once: true })

    const iterator = queue[Symbol.asyncIterator]()
    try {
      while (true) {
        const next = await iterator.next()
        if (next.done) return
        yield normalizeEvent(next.value, state)
      }
    } finally {
      signal?.removeEventListener("abort", remove)
      remove()
    }
  }

  /** Opens the one upstream subscription when the first browser attaches. */
  private ensureUpstream(): void {
    if (this.upstream) return
    const iterator = this.client.event.subscribe()[Symbol.asyncIterator]()
    this.upstream = iterator
    void this.pump(iterator)
  }

  /** Fans one upstream stream out to every attached subscriber. */
  private async pump(iterator: AsyncIterator<V2Event>): Promise<void> {
    try {
      while (true) {
        const next = await iterator.next()
        if (next.done) break
        for (const queue of this.subscribers) queue.push(next.value)
      }
    } catch {
      // A dropped upstream ends this pump; subscribers fall through to `done`
      // and reconnect on their next request.
    }
    if (this.upstream === iterator) this.upstream = undefined
    if (this.upstream === undefined) {
      for (const queue of this.subscribers) queue.close()
      this.subscribers.clear()
    }
  }

  /** Closes the upstream subscription when the last browser leaves. */
  private stopUpstream(): void {
    const iterator = this.upstream
    if (!iterator) return
    this.upstream = undefined
    void iterator.return?.()
  }
}
