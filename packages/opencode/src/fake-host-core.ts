import type {
  BackgroundJob,
  CompactionOutcome,
  EventEnvelope,
  FormAnswer,
  FormRequest,
  PermissionDecision,
  Schedule,
  SessionContext,
  TranscriptPageRequest,
} from "@openchat/contracts"
import { BackendError } from "./errors"
import type {
  AppsSnapshot,
  ChatBackend,
  CompactOptions,
  CreateScheduleInput,
  CreateSessionInput,
  PromptInput,
  PromptResult,
  SearchInput,
  SearchOutcome,
  SessionFlags,
} from "./index"

/**
 * Test-only decorator for `FakeBackend`: while `down`, every host call rejects
 * like a refused upstream and the event stream ends, exactly as it does when
 * the service behind `OPENCODE_URL` goes away. The E2E control route flips it
 * so the browser can watch an outage and a reconnect without stopping the BFF.
 *
 * This is not a tunnel feature: it simulates the one backend state the live
 * adapter already produces, and it exists only in `BACKEND_MODE=fake`.
 */
export class FakeHostSwitchCore {
  private hostDown = false
  private stop = new AbortController()

  constructor(protected readonly backend: ChatBackend) {}

  get down(): boolean {
    return this.hostDown
  }

  /** The wrapped backend, so the fake-mode probe can reach its test hooks. */
  get inner(): ChatBackend {
    return this.backend
  }

  /**
   * Optional owner browser (openchat#221), delegated to the wrapped backend.
   * While the host is down it is hidden (undefined), so the BFF answers its
   * fixed 404 and the pane shows the permanent unavailable state. This is a
   * deliberate fake-only choice: a guarded port would model an outage as the
   * retryable 502 the real adapter produces, but no e2e drives the browser
   * pane through a host outage, and hiding keeps the route gate try-free.
   */
  get browser(): ChatBackend["browser"] {
    return this.down ? undefined : this.backend.browser
  }

  get capabilities(): ChatBackend["capabilities"] {
    const inner = this.backend.capabilities
    if (!inner) return undefined
    return {
      registry: () => { this.guard(); return inner.registry() },
      session: (id) => { this.guard(); return inner.session(id) },
      patch: (id, input) => { this.guard(); return inner.patch(id, input) },
    }
  }

  setHostDown(down: boolean): void {
    if (down === this.hostDown) return
    this.hostDown = down
    if (!down) return
    // A real upstream drop ends every open stream; aborting the inner iterator
    // makes the fake do the same, so EventSource sees an error and reconnects.
    this.stop.abort()
    this.stop = new AbortController()
  }

  protected guard(): void {
    if (this.hostDown) {
      throw new BackendError("unavailable", "The OpenCode host is not reachable")
    }
  }

  async info(): ReturnType<ChatBackend["info"]> {
    this.guard()
    return this.backend.info()
  }

  async listSessions(): ReturnType<ChatBackend["listSessions"]> {
    this.guard()
    return this.backend.listSessions()
  }

  async listOwnedSessionIDs(options?: { requireComplete?: boolean }): Promise<string[]> {
    this.guard()
    if (!this.backend.listOwnedSessionIDs) throw new BackendError("unsupported", "Owner inventory unavailable")
    return this.backend.listOwnedSessionIDs(options)
  }

  async createSession(input: CreateSessionInput): ReturnType<ChatBackend["createSession"]> {
    this.guard()
    return this.backend.createSession(input)
  }

  async renameSession(
    sessionID: string,
    title: string,
  ): ReturnType<ChatBackend["renameSession"]> {
    this.guard()
    return this.backend.renameSession(sessionID, title)
  }

  async setSessionFlags(
    sessionID: string,
    flags: SessionFlags,
  ): ReturnType<ChatBackend["setSessionFlags"]> {
    this.guard()
    return this.backend.setSessionFlags(sessionID, flags)
  }

  async pauseSession(sessionID: string): ReturnType<ChatBackend["pauseSession"]> {
    this.guard()
    return this.backend.pauseSession(sessionID)
  }

  async resumeSession(sessionID: string): ReturnType<ChatBackend["resumeSession"]> {
    this.guard()
    return this.backend.resumeSession(sessionID)
  }

  async deleteSession(sessionID: string): Promise<void> {
    this.guard()
    return this.backend.deleteSession(sessionID)
  }

  async putInstruction(
    sessionID: string,
    key: string,
    value: string,
  ): ReturnType<ChatBackend["putInstruction"]> {
    this.guard()
    return this.backend.putInstruction(sessionID, key, value)
  }

  async listMessages(sessionID: string): ReturnType<ChatBackend["listMessages"]> {
    this.guard()
    return this.backend.listMessages(sessionID)
  }

  async listMessagePage(sessionID: string, page: TranscriptPageRequest): ReturnType<ChatBackend["listMessagePage"]> {
    this.guard()
    return this.backend.listMessagePage(sessionID, page)
  }

  async forkSession(
    sessionID: string,
    beforeMessageID: string,
  ): ReturnType<ChatBackend["forkSession"]> {
    this.guard()
    return this.backend.forkSession(sessionID, beforeMessageID)
  }

  async prompt(sessionID: string, input: PromptInput): Promise<PromptResult> {
    this.guard()
    return this.backend.prompt(sessionID, input)
  }

  async listInbox(sessionID: string): ReturnType<ChatBackend["listInbox"]> {
    this.guard()
    return this.backend.listInbox(sessionID)
  }

  async cancelQueued(sessionID: string, messageID: string): Promise<void> {
    this.guard()
    return this.backend.cancelQueued(sessionID, messageID)
  }

  async interrupt(sessionID: string): Promise<void> {
    this.guard()
    return this.backend.interrupt(sessionID)
  }

  async listModels(): ReturnType<ChatBackend["listModels"]> {
    this.guard()
    return this.backend.listModels()
  }

  async listAgents(): ReturnType<ChatBackend["listAgents"]> {
    this.guard()
    return this.backend.listAgents()
  }

  async listProviders(): ReturnType<ChatBackend["listProviders"]> {
    this.guard()
    return this.backend.listProviders()
  }

  async connectProviderKey(...args: Parameters<ChatBackend["connectProviderKey"]>): Promise<void> {
    this.guard()
    return this.backend.connectProviderKey(...args)
  }

  async startProviderOAuth(
    ...args: Parameters<ChatBackend["startProviderOAuth"]>
  ): ReturnType<ChatBackend["startProviderOAuth"]> {
    this.guard()
    return this.backend.startProviderOAuth(...args)
  }

  async providerOAuthStatus(
    ...args: Parameters<ChatBackend["providerOAuthStatus"]>
  ): ReturnType<ChatBackend["providerOAuthStatus"]> {
    this.guard()
    return this.backend.providerOAuthStatus(...args)
  }

  async completeProviderOAuth(
    ...args: Parameters<ChatBackend["completeProviderOAuth"]>
  ): Promise<void> {
    this.guard()
    return this.backend.completeProviderOAuth(...args)
  }

  async cancelProviderOAuth(
    ...args: Parameters<ChatBackend["cancelProviderOAuth"]>
  ): Promise<void> {
    this.guard()
    return this.backend.cancelProviderOAuth(...args)
  }

  async hostDefaultModel(): ReturnType<ChatBackend["hostDefaultModel"]> {
    this.guard()
    return this.backend.hostDefaultModel()
  }

  async listPermissions(sessionID: string) {
    this.guard()
    return this.backend.listPermissions(sessionID)
  }

  async replyPermission(
    sessionID: string,
    requestID: string,
    decision: PermissionDecision,
  ): Promise<void> {
    this.guard()
    return this.backend.replyPermission(sessionID, requestID, decision)
  }

  async listForms(sessionID: string): Promise<FormRequest[]> {
    this.guard()
    return this.backend.listForms(sessionID)
  }

  async replyForm(sessionID: string, formID: string, answer: FormAnswer): Promise<void> {
    this.guard()
    return this.backend.replyForm(sessionID, formID, answer)
  }

  async listApps(): Promise<AppsSnapshot> {
    this.guard()
    return this.backend.listApps()
  }

  async connectApp(name: string): Promise<void> {
    this.guard()
    return this.backend.connectApp(name)
  }

  async disconnectApp(name: string): Promise<void> {
    this.guard()
    return this.backend.disconnectApp(name)
  }

  async search(input: SearchInput): Promise<SearchOutcome> {
    this.guard()
    return this.backend.search(input)
  }

  async sessionContext(sessionID: string): Promise<SessionContext> {
    this.guard()
    return this.backend.sessionContext(sessionID)
  }

  async compact(sessionID: string, options?: CompactOptions): Promise<CompactionOutcome> {
    this.guard()
    return this.backend.compact(sessionID, options)
  }

  async listSchedules(sessionID: string): Promise<Schedule[]> {
    this.guard()
    return this.backend.listSchedules(sessionID)
  }

  async createSchedule(input: CreateScheduleInput): Promise<Schedule> {
    this.guard()
    return this.backend.createSchedule(input)
  }

  async pauseSchedule(id: string): Promise<Schedule> {
    this.guard()
    return this.backend.pauseSchedule(id)
  }

  async resumeSchedule(id: string): Promise<Schedule> {
    this.guard()
    return this.backend.resumeSchedule(id)
  }

  async listAutomationRuns(
    scheduleID: string,
    limit?: number,
  ): ReturnType<ChatBackend["listAutomationRuns"]> {
    this.guard()
    return this.backend.listAutomationRuns(scheduleID, limit)
  }

  async deleteSchedule(id: string): Promise<void> {
    this.guard()
    return this.backend.deleteSchedule(id)
  }

  async listJobs(): Promise<BackgroundJob[]> {
    this.guard()
    return this.backend.listJobs()
  }

  async listWorktrees(): ReturnType<ChatBackend["listWorktrees"]> {
    this.guard()
    return this.backend.listWorktrees()
  }

  async createWorktree(
    ...args: Parameters<ChatBackend["createWorktree"]>
  ): ReturnType<ChatBackend["createWorktree"]> {
    this.guard()
    return this.backend.createWorktree(...args)
  }

  async removeWorktree(...args: Parameters<ChatBackend["removeWorktree"]>): Promise<void> {
    this.guard()
    return this.backend.removeWorktree(...args)
  }

  async *subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
    if (this.hostDown || signal?.aborted) return

    // The BFF's route signal and the switch's own outage signal both tear the
    // inner subscription down. Without the inner abort, the fake would keep a
    // subscriber that no longer has a response to write to.
    const local = new AbortController()
    const stop = () => local.abort()
    this.stop.signal.addEventListener("abort", stop, { once: true })
    signal?.addEventListener("abort", stop, { once: true })

    try {
      for await (const event of this.backend.subscribe(local.signal)) {
        if (this.hostDown) return
        yield event
      }
    } finally {
      this.stop.signal.removeEventListener("abort", stop)
      signal?.removeEventListener("abort", stop)
      local.abort()
    }
  }
}
