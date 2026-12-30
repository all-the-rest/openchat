import { EVENT } from "@openchat/contracts"
import type {
  AgentInfo,
  BackgroundJob,
  CompactionOutcome,
  CreateWorktreeRequest,
  EventEnvelope,
  FakeScenario,
  InboxEntry,
  Message,
  ModelInfo,
  ModelRef,
  PermissionDecision,
  PermissionRequest,
  SearchSource,
  ServerInfo,
  SessionContext,
  SessionInfo,
  TranscriptPage,
  TranscriptPageRequest,
  WorktreeInfo,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import type {
  AppsSnapshot,
  ChatBackend,
  CompactOptions,
  PromptInput,
  PromptResult,
  SearchInput,
  SearchOutcome,
} from "./index"
import { recordPrompt } from "./fake-completion"
import { FakeIntegrations } from "./fake-integrations"
import type { FakeProviderRecord } from "./fake-integrations"
import { FakeTaskStore } from "./fake-tasks"
import { FakeWorktreeStore } from "./fake-worktrees"
import { FakeCompaction } from "./fake-compaction"
import { FakeEvents } from "./fake-events"
import { FakeForms } from "./fake-forms"
import { FakeSessionLifecycle } from "./fake-session-lifecycle"
import { FakeSessionStore } from "./fake-sessions"
import { fakeMessagePage } from "./fake-message-page"
import { createFakeBrowser, FakeBrowserSurface } from "./fake-browser"
import { forkSessionState } from "./fake-fork"
import { FakeRunner } from "./fake-runs"
import { FakePermissions } from "./fake-permissions"
import { fakeSearch } from "./fake-search"
import { clone, PartWriter } from "./fake-parts"
import type {
  FakeBackendOptions,
  QueuedPrompt,
  RecordedPrompt,
  RunState,
} from "./fake-state"
import { longTranscriptMessages, seedFakeChats } from "./fake-seed"

export type { FakeBackendOptions, RecordedPrompt } from "./fake-state"

/** Recorded prompt plus the full switch target of a fallback retry. */
type RecordedPromptWithRef = RecordedPrompt & { modelRef?: ModelRef }

/** Deterministic in-memory backend; task methods come from `FakeTaskStore`. */
export class FakeBackend extends FakeSessionLifecycle implements ChatBackend {
  protected readonly store = new FakeSessionStore()
  private readonly runner: FakeRunner
  protected readonly clock: () => number
  private readonly workspace: string
  private readonly version: string
  private readonly disabledSources: readonly SearchSource[]
  private readonly failingSources: readonly SearchSource[]
  private readonly integrations: FakeIntegrations
  private readonly onAppAction?: (action: "connect" | "disconnect", name: string) => void
  protected readonly events: FakeEvents
  private readonly permissions: FakePermissions
  protected readonly forms: FakeForms
  protected readonly compaction: FakeCompaction
  private readonly worktrees: FakeWorktreeStore
  private readonly recorded = new Map<string, RecordedPrompt>()
  /** Sessions whose scripted `fallback:` failure has already fired once. */
  private readonly fallbackFired = new Set<string>()
  protected readonly parts: PartWriter
  readonly browser: FakeBrowserSurface

  constructor(options: FakeBackendOptions = {}) {
    super({
      now: options.now,
      jobs: options.seedJobs,
      appsAvailable: options.appsAvailable,
      googleState: options.googleState,
      googleSidecars: options.googleSidecars,
    })
    this.clock = options.now ?? (() => Date.now())
    this.workspace = options.workspace ?? "/workspace"
    this.version = options.version ?? "0.1.0-fake"
    this.disabledSources = options.disabledSources ?? []
    this.failingSources = options.failingSources ?? []
    this.integrations = new FakeIntegrations({
      now: this.clock,
      seedModels: options.seedModels,
      oauthDelayMs: options.oauthDelayMs,
    })
    this.onAppAction = options.onAppAction
    this.events = new FakeEvents(this.clock)
    this.browser = createFakeBrowser(this.events, this.clock)
    this.compaction = new FakeCompaction({
      emit: (type, sid, data, durable) => this.events.emit(type, sid, data, durable),
      isStreaming: (sid) => this.runner.isStreaming(sid),
      usageTokens: options.usageTokens ?? 1_200,
      nextID: () => this.events.nextID("cmp"),
    })
    this.permissions = new FakePermissions((type, sid, data, durable) =>
      this.events.emit(type, sid, data, durable),
    )
    this.worktrees = new FakeWorktreeStore({ workspace: this.workspace })
    this.forms = new FakeForms((type, sid, data, durable) =>
      this.events.emit(type, sid, data, durable),
    )
    this.parts = new PartWriter({
      nextID: (prefix) => this.events.nextID(prefix),
      clock: () => this.clock(),
      emit: (type, sid, data, durable) => this.events.emit(type, sid, data, durable),
    })
    this.runner = new FakeRunner({
      emit: (type, sid, data, durable) => this.events.emit(type, sid, data, durable),
      nextID: () => this.events.nextID("msg"),
      clock: () => this.clock(),
      parts: this.parts,
      scenario: options.scenario ?? "default",
      delayMs: options.delayMs,
      messages: (sid) => this.requireSession(sid).messages,
      touch: (sid) => {
        this.requireSession(sid).info.updated = this.clock()
      },
      usage: (sid) => this.compaction.noteRun(sid),
    })
    // The development and E2E sidebar always has one nested pair and one chat
    // with a read-only document part (#96 slice 2).
    seedFakeChats(this.store, options, this.workspace, this.clock())
  }

  async info(): Promise<ServerInfo> {
    return { version: this.version, mode: "fake", workspace: this.workspace }
  }

  async deleteSession(sessionID: string): Promise<void> {
    this.requireSession(sessionID)
    // Drop the run and its queue first: the scripted run must not promote a
    // queued prompt into a session that no longer exists.
    this.runner.drop(sessionID)
    this.store.remove(sessionID)
    this.recorded.delete(sessionID)
    this.fallbackFired.delete(sessionID)
    this.forms.forget(sessionID)
  }

  async listMessages(sessionID: string): Promise<Message[]> {
    return this.requireSession(sessionID).messages.map((message) => clone(message))
  }

  async listMessagePage(sessionID: string, page: TranscriptPageRequest): Promise<TranscriptPage> {
    return clone(fakeMessagePage(this.requireSession(sessionID).messages, page))
  }

  async forkSession(sessionID: string, beforeMessageID: string): Promise<SessionInfo> {
    const parent = this.requireSession(sessionID)
    const forked = forkSessionState(parent, beforeMessageID, {
      id: this.events.nextID("ses"),
      now: this.clock(),
    })
    if (!forked) {
      throw new BackendError("invalid", `Unknown message: ${beforeMessageID}`)
    }
    this.store.seed(forked)
    this.events.emit(EVENT.sessionCreated, forked.info.id, {
      sessionID: forked.info.id,
      title: forked.info.title,
      directory: forked.info.directory,
      branchOf: forked.info.branchOf,
      branchBefore: forked.info.branchBefore,
    }, true)
    return clone(forked.info)
  }

  async prompt(sessionID: string, input: PromptInput): Promise<PromptResult> {
    const session = this.requireSession(sessionID)
    if (session.info.paused) {
      throw new BackendError("conflict", "session is paused")
    }
    recordPrompt(this.recorded, sessionID, input)
    if (input.modelRef !== undefined) {
      const entry = this.recorded.get(sessionID)
      if (entry) Object.assign(entry, { modelRef: input.modelRef })
    }
    const active = this.runner.isStreaming(sessionID)
    if (active && input.delivery !== "queue") {
      throw new BackendError("conflict", `Session ${sessionID} already has an active run`)
    }

    const userMessage = this.createUserMessage(sessionID, input)
    session.messages.push(userMessage)
    session.info.updated = userMessage.created

    if (active) {
      this.runner.enqueue(sessionID, {
        messageID: userMessage.id,
        text: input.text,
        created: userMessage.created,
      })
      // The assistant message waits for the active turn to end, keeping order.
      return { messageID: userMessage.id, queued: true }
    }

    // The `fallback:` scripted failure is one-shot: the first matching prompt
    // fails, the engine's retry (same text, now with a modelRef) succeeds.
    const wantsFailure = /^fallback(?:-text)?:/.test(input.text.trimStart())
    const alreadyFired = this.fallbackFired.has(sessionID)
    if (wantsFailure) this.fallbackFired.add(sessionID)
    const assistantMessage = this.runner.start(sessionID, input.text, alreadyFired)
    return { messageID: assistantMessage.id }
  }

  async listInbox(sessionID: string): Promise<InboxEntry[]> {
    this.requireSession(sessionID)
    return this.runner.queued(sessionID).map((entry) => ({
      id: entry.messageID, sessionID, kind: "user", text: entry.text,
      delivery: "queue", created: entry.created,
    }))
  }

  async cancelQueued(sessionID: string, messageID: string): Promise<void> {
    const session = this.requireSession(sessionID)
    if (!this.runner.cancelQueued(sessionID, messageID)) {
      throw new BackendError("not_found", `Unknown queued message: ${messageID}`)
    }
    // A cancelled turn must not stay pinned as pending in the transcript.
    const messageIndex = session.messages.findIndex((message) => message.id === messageID)
    if (messageIndex !== -1) session.messages.splice(messageIndex, 1)
    this.events.emit(EVENT.inboxCancelled, sessionID, { sessionID, messageID }, true)
  }

  async interrupt(sessionID: string): Promise<void> {
    this.runner.interrupt(sessionID)
    this.settleInterruptedSubagentJobs(sessionID)
  }

  async listModels(): Promise<ModelInfo[]> { return this.integrations.models() }

  async listProviders() { return this.integrations.providers() }

  async connectProviderKey(input: Parameters<ChatBackend["connectProviderKey"]>[0]): Promise<void> {
    this.integrations.connectKey(input)
  }

  async startProviderOAuth(input: Parameters<ChatBackend["startProviderOAuth"]>[0]) {
    return this.integrations.startOAuth(input)
  }

  async providerOAuthStatus(input: { providerID: string; attemptID: string }) {
    return this.integrations.oauthStatus(input.attemptID)
  }

  async completeProviderOAuth(input: {
    providerID: string
    attemptID: string
    code?: string
  }): Promise<void> {
    this.integrations.completeOAuth(input.attemptID)
  }

  async cancelProviderOAuth(input: { providerID: string; attemptID: string }): Promise<void> {
    this.integrations.cancelOAuth(input.attemptID)
  }

  async hostDefaultModel(): Promise<ModelInfo | null> { return this.integrations.defaultModel() }

  /** Fake-mode probe: key connects and OAuth counters; never the secret. */
  recordedProviders(): FakeProviderRecord {
    return this.integrations.recorded()
  }

  async listAgents(): Promise<AgentInfo[]> {
    return [{ id: "build", name: "Build", description: "Deterministic scenario runner" }]
  }

  async listPermissions(sessionID: string): Promise<PermissionRequest[]> {
    this.requireSession(sessionID)
    return this.permissions.list(sessionID)
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: PermissionDecision,
  ): Promise<void> {
    this.requireSession(sessionID)
    const request = this.permissions.reply(sessionID, requestID, decision)
    // #73 standing-rule mirror of the Hans reply coupling: an `always`
    // answer creates the `auto` rule Hans derives (tool + exact first
    // resource, 256-char cap, never for the `code` tool). Deny and once
    // create nothing.
    if (decision === "always" && request.tool !== "code") {
      const resource = request.resources[0] ?? request.action
      if (resource.length > 0 && Array.from(resource).length <= 256) {
        await this.createRule({
          actionPattern: { tool: request.tool, resource },
          mode: "auto",
          note: `Created from permission request ${request.id}`,
        })
      }
    }
  }

  /** Fake-mode probe: the completion a session was created with. */
  sessionCompletion(sessionID: string): { model?: string; agent?: string } {
    const session = this.requireSession(sessionID)
    return { model: session.model, agent: session.agent }
  }

  /** Fake-mode probe: the last accepted prompt, including model and agent. */
  recordedPrompt(sessionID: string): RecordedPromptWithRef | undefined {
    return this.recorded.get(sessionID) as RecordedPromptWithRef | undefined
  }

  /** Fake-mode control: raises an approval the browser must answer. */
  askPermission(sessionID: string, tool: string, action: string, resources: readonly string[] = []): PermissionRequest {
    this.requireSession(sessionID)
    return this.permissions.ask(sessionID, tool, action, resources)
  }

  /** Fake-mode control: appends one deterministic background job row. */
  seedJob(job: BackgroundJob): BackgroundJob {
    return this.addJob(job)
  }

  /** Fake-mode fixture control (#92): append the deterministic rich transcript. */
  seedTranscript(sessionID: string, count: number): number {
    const session = this.requireSession(sessionID)
    const messages = longTranscriptMessages(sessionID, count, this.clock(), this.events.nextID("msg"))
    session.messages.push(...messages)
    session.info.updated = this.clock()
    return messages.length
  }

  async listApps(): Promise<AppsSnapshot> {
    return this.apps.list()
  }

  async connectApp(name: string): Promise<void> {
    await this.apps.connect(name)
    this.onAppAction?.("connect", name)
  }

  async disconnectApp(name: string): Promise<void> {
    await this.apps.disconnect(name)
    this.onAppAction?.("disconnect", name)
  }

  async listWorktrees(): Promise<WorktreeInfo[]> {
    return this.worktrees.list()
  }

  async createWorktree(input: CreateWorktreeRequest): Promise<WorktreeInfo> {
    return this.worktrees.create(input)
  }

  async removeWorktree(directory: string, force: boolean): Promise<void> {
    await this.worktrees.remove(directory, force)
  }

  /** Fake-mode control: the next unforced removal of this tree is refused. */
  markWorktreeDirty(directory: string): void {
    this.worktrees.markDirty(directory)
  }

  async search(input: SearchInput): Promise<SearchOutcome> {
    const sessions = this.store.list().map((session) => ({
      info: session.info, messages: session.messages,
    }))
    return fakeSearch(
      input, sessions, this.apps.searchOptions(this.disabledSources, this.failingSources),
    )
  }

  subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
    return this.events.subscribe(signal)
  }

  async sessionContext(sessionID: string): Promise<SessionContext> {
    this.requireSession(sessionID)
    return this.compaction.context(sessionID)
  }

  async compact(sessionID: string, options?: CompactOptions): Promise<CompactionOutcome> {
    this.requireSession(sessionID)
    return this.compaction.compact(sessionID, options)
  }

  private createUserMessage(sessionID: string, input: PromptInput): Message {
    return {
      id: input.id ?? this.events.nextID("msg"), sessionID, role: "user",
      parts: [{ type: "text", id: this.events.nextID("part"), text: input.text }],
      created: this.clock(), status: "complete",
    }
  }

}
