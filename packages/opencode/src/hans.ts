import type {
  AgentInfo,
  AutomationRun,
  EventEnvelope,
  Message,
  ModelInfo,
  Schedule,
  ServerInfo,
  SessionContext,
  SessionInfo,
} from "@openchat/contracts"
import type {
  ChatBackend,
  CreateScheduleInput,
  CreateSessionInput,
  PromptInput,
  PromptResult,
  SessionFlags,
} from "./index"
import { truncateChars, type Sanitize } from "./hans-sanitize"
import { BackendError } from "./errors"
import { HansClient } from "./hans-client"
import type { FetchLike } from "./hans-client"
import { HansEvents } from "./hans-events"
import { HansGlobalEventsConsumer } from "./hans-global-events"
import type { HansGlobalEventsDelay, HansGlobalEventsOptions } from "./hans-global-events"
import { currentHansUser } from "./hans-identity"
import { provisionHansAccount } from "./hans-user-admin"
import { reconcileHansAccounts } from "./hans-account-sync"
import { HansModelCatalogue } from "./hans-models"
import { HansBrowserSurface } from "./hans-browser"
import { HansPhase3Surface } from "./hans-phase3"
import { HansRun } from "./hans-run"
import {
  forkBeforeMessageId,
  normalizeSessionContext,
  pauseHansSession,
  resumeHansSession,
  setHansSessionFlags,
} from "./hans-sessions"
import {
  normalizeAgents,
  normalizeMessages,
  normalizeSession,
  normalizeSessionList,
  MAX_SESSION_LIST,
} from "./hans-normalize"
import { asRecord, idText } from "./hans-records"
import {
  createHansSchedule,
  deleteHansSchedule,
  listHansAutomationRuns,
  listHansSchedules,
  pauseHansSchedule,
  resumeHansSchedule,
} from "./hans-schedules"
import { runHansPrompt } from "./hans-turn"

export interface HansBackendOptions {
  baseUrl: string
  username: string
  password: string
  workspace: string
  /** SSO header name for per-request identity (issue #99); empty = off. */
  ssoHeader?: string
  /** Legacy `HANS_MODEL`: empty-catalogue fallback + default preference, never a lock. */
  model?: string
  /** Total deadline for non-stream requests incl. body reads. Default 30 s. */
  requestTimeoutMs?: number
  /** Idle deadline for turn streams; resets on every chunk/frame. Default 300 s. */
  streamIdleTimeoutMs?: number
  fetchImpl?: FetchLike
  now?: () => number
  globalEventsDelay?: HansGlobalEventsDelay // injectable reconnect wait (tests)
  globalEventsRandom?: () => number // injectable jitter source (tests)
  globalEventsNow?: () => number // injectable sustained-check clock (tests)
}

const MAX_SESSION_AGENTS = 512 // evict least-recently tracked beyond the cap
const MAX_TRACKED_AGENT = 200 // sanitized+bounded cap for retained agent strings

function requiredSession(raw: unknown, workspace: string, sanitize: Sanitize): SessionInfo {
  const session = normalizeSession(raw, workspace, sanitize)
  if (!session) {
    throw new BackendError("unavailable", "Hans backend returned an invalid session")
  }
  return session
}

/** Hans adapter behind the ChatBackend port; phase-2/3 surfaces live in
 * `HansPhase2Surface`/`HansPhase3Surface`; parity gaps throw `unsupported` (#64). */
export class HansBackend extends HansPhase3Surface implements ChatBackend {
  private readonly now: () => number
  private readonly model?: string
  private readonly attentionOwner: () => string | undefined
  private readonly catalogue: HansModelCatalogue
  private readonly events: HansEvents
  readonly browser = new HansBrowserSurface(this.client)
  /** One global stream per principal (#99); created lazily in its context. */
  private readonly globalEvents = new Map<string, HansGlobalEventsConsumer>()
  private readonly globalEventsOptions: HansGlobalEventsOptions
  private readonly activeRuns = new Map<string, HansRun>()
  private readonly acceptedRuns = new Set<string>()
  private readonly sessionAgents = new Map<string, string>()
  private readonly automationsInFlight = new Map<string, Promise<unknown>>()
  private commandCounter = 0

  constructor(options: HansBackendOptions) {
    const client = new HansClient({
      baseUrl: options.baseUrl,
      username: options.username,
      password: options.password,
      ssoHeader: options.ssoHeader,
      requestTimeoutMs: options.requestTimeoutMs,
      streamIdleTimeoutMs: options.streamIdleTimeoutMs,
      fetchImpl: options.fetchImpl,
    })
    const now = options.now ?? (() => Date.now())
    const events = new HansEvents(now)
    super(client, options.workspace, (type, data) => events.emit(type, data))
    this.attentionOwner = options.ssoHeader?.trim() ? currentHansUser : () => options.username
    this.now = now
    const model = options.model?.trim()
    this.model = model && model.length > 0 ? model : undefined
    this.catalogue = new HansModelCatalogue(this.client, this.model)
    this.events = events
    this.globalEventsOptions = {
      delay: options.globalEventsDelay,
      random: options.globalEventsRandom,
      now: options.globalEventsNow,
    }
  }

  dispose(): void {
    // server shutdown (app.stop) calls this
    for (const consumer of this.globalEvents.values()) consumer.dispose()
    this.globalEvents.clear()
  }

  private trackSession(
    raw: unknown,
    fallbackID?: string,
    fallbackAgent?: string,
  ): void {
    const record = asRecord(raw)
    const id = idText(record?.id) ?? fallbackID
    const rawAgent = typeof record?.agent === "string" ? record.agent : undefined
    const cleanAgent = this.client.sanitize(rawAgent ?? fallbackAgent ?? "")
    const agent = truncateChars(cleanAgent, MAX_TRACKED_AGENT)
    if (id && agent.length > 0) {
      this.sessionAgents.delete(id) // re-tracking refreshes LRU position
      this.sessionAgents.set(id, agent)
    }
    while (this.sessionAgents.size > MAX_SESSION_AGENTS) {
      const oldest = this.sessionAgents.keys().next().value
      if (oldest !== undefined) this.sessionAgents.delete(oldest)
    }
  }

  async info(): Promise<ServerInfo> {
    const health = await this.client.requestJson<unknown>("GET", "/api/health")
    const record = asRecord(health)
    const rawVersion = typeof record?.version === "string" ? record.version : ""
    return {
      version: this.client.sanitize(rawVersion),
      mode: "hans",
      workspace: this.workspace,
    }
  }

  async provisionAccount(
    account: Parameters<NonNullable<ChatBackend["provisionAccount"]>>[0],
    actorID: string,
  ): Promise<void> {
    await provisionHansAccount(this.client, account, actorID)
  }

  async reconcileAccounts(
    accounts: Parameters<NonNullable<ChatBackend["reconcileAccounts"]>>[0],
    syncUser: string,
  ): ReturnType<NonNullable<ChatBackend["reconcileAccounts"]>> {
    return reconcileHansAccounts(this.client, accounts, syncUser)
  }

  async listSessions(): Promise<SessionInfo[]> {
    const body = await this.client.requestJson<unknown>("GET", "/api/sessions")
    const data = asRecord(body)?.data
    if (Array.isArray(data)) {
      for (const item of data.slice(0, MAX_SESSION_LIST)) this.trackSession(item)
    }
    return normalizeSessionList(data, this.workspace, this.client.sanitize)
  }

  async listOwnedSessionIDs(): Promise<string[]> {
    const owner = this.attentionOwner()
    if (!owner) return []
    const body = await this.client.requestJson<unknown>("GET", "/api/sessions")
    const data = asRecord(body)?.data
    if (!Array.isArray(data)) throw new BackendError("unavailable", "Invalid Hans session list")
    return data.slice(0, MAX_SESSION_LIST).flatMap((raw) => {
      const row = asRecord(raw)
      return row?.username === owner && typeof row.id === "string" && this.client.sanitize(row.id) === row.id
        ? [row.id] : []
    })
  }

  async createSession(input: CreateSessionInput): Promise<SessionInfo> {
    // Hans owns its workspace, so `directory` has no API field (model is Hans-validated).
    const body: Record<string, unknown> = {}
    if (input.title !== undefined) body.title = input.title
    if (input.agent !== undefined) body.agent = input.agent
    if (input.model !== undefined) body.model = input.model
    const raw = await this.client.requestJson<unknown>("POST", "/api/sessions", body)
    this.trackSession(raw, undefined, input.agent)
    return requiredSession(raw, this.workspace, this.client.sanitize)
  }

  async renameSession(sessionID: string, title: string): Promise<SessionInfo> {
    const raw = await this.client.requestJson<unknown>(
      "PATCH",
      `/api/sessions/${encodeURIComponent(sessionID)}`,
      { title },
    )
    this.trackSession(raw, sessionID)
    return requiredSession(raw, this.workspace, this.client.sanitize)
  }

  async setSessionFlags(sessionID: string, flags: SessionFlags): Promise<SessionInfo> {
    return setHansSessionFlags(this.client, this.workspace, sessionID, flags)
  }

  async pauseSession(sessionID: string): Promise<SessionInfo> {
    return pauseHansSession(this.client, this.workspace, sessionID)
  }

  async resumeSession(sessionID: string): Promise<SessionInfo> {
    return resumeHansSession(this.client, this.workspace, sessionID)
  }

  async deleteSession(sessionID: string): Promise<void> {
    await this.client.requestJson<unknown>(
      "DELETE",
      `/api/sessions/${encodeURIComponent(sessionID)}`,
    )
    this.sessionAgents.delete(sessionID)
  }

  async listMessages(sessionID: string): Promise<Message[]> {
    const raw = await this.client.requestJson<unknown>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionID)}`,
    )
    this.trackSession(raw, sessionID)
    return normalizeMessages(
      asRecord(raw)?.messages,
      sessionID,
      this.client.sanitize,
    )
  }

  async forkSession(sessionID: string, beforeMessageID: string): Promise<SessionInfo> {
    const boundary = forkBeforeMessageId(beforeMessageID)
    const raw = await this.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionID)}/fork`,
      { beforeMessageId: boundary },
    )
    const session = requiredSession(raw, this.workspace, this.client.sanitize)
    this.trackSession(raw, session.id, this.sessionAgents.get(sessionID))
    return session
  }

  async prompt(sessionID: string, input: PromptInput): Promise<PromptResult> {
    return runHansPrompt(
      {
        client: this.client,
        events: this.events,
        model: this.model,
        catalogueIDs: (requestedModel) => this.catalogue.ids(requestedModel),
        activeRuns: this.activeRuns,
        acceptedRuns: this.acceptedRuns,
        sessionAgents: this.sessionAgents,
        nextCommandID: () => `hans-command-${(this.commandCounter += 1)}`,
        now: this.now,
        onSessionRead: (raw, fallbackID) => this.trackSession(raw, fallbackID),
        claimGateReply: (type, id) => this.gateReplies.claim(type, id),
      },
      sessionID,
      input,
    )
  }

  async interrupt(sessionID: string): Promise<void> {
    const run = this.activeRuns.get(sessionID)
    run?.markInterrupted()
    try {
      await this.client.requestJson<unknown>(
        "POST",
        `/api/sessions/${encodeURIComponent(sessionID)}/interrupt`,
      )
    } catch (error) {
      run?.clearInterrupted()
      throw error
    }
    run?.abortStream()
  }

  async listModels(): Promise<ModelInfo[]> {
    return this.catalogue.load(true)
  }

  async hostDefaultModel(): Promise<ModelInfo | null> {
    const models = await this.catalogue.load(false)
    return (
      models.find((model) => model.default === true) ??
      (this.model ? models.find((model) => model.id === this.model) : undefined) ??
      null
    )
  }

  async listAgents(): Promise<AgentInfo[]> {
    const body = await this.client.requestJson<unknown>("GET", "/api/agents")
    return normalizeAgents(asRecord(body)?.data, this.client.sanitize)
  }

  async sessionContext(sessionID: string): Promise<SessionContext> {
    const body = await this.client.requestJson<unknown>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionID)}/context`,
    )
    // `/context` has no agent; probe the single detail row once when untracked.
    if (!this.sessionAgents.has(sessionID)) {
      try {
        const detail = await this.client.requestJson<unknown>(
          "GET",
          `/api/sessions/${encodeURIComponent(sessionID)}`,
        )
        const detailID = idText(asRecord(detail)?.id)
        if (detailID === undefined || detailID === sessionID) {
          this.trackSession(detail, sessionID)
        }
      } catch { /* best-effort tracking; keep the context response */ }
    }
    return normalizeSessionContext(body, this.activeRuns.has(sessionID))
  }

  async listSchedules(sessionID: string): Promise<Schedule[]> {
    return listHansSchedules(this.client, sessionID, () => this.fetchAutomations())
  }

  async createSchedule(input: CreateScheduleInput): Promise<Schedule> {
    return createHansSchedule(this.client, input, this.now)
  }

  async pauseSchedule(id: string): Promise<Schedule> {
    return pauseHansSchedule(this.client, id)
  }

  async resumeSchedule(id: string): Promise<Schedule> {
    return resumeHansSchedule(this.client, id)
  }

  async deleteSchedule(id: string): Promise<void> {
    await deleteHansSchedule(this.client, id)
  }

  async listAutomationRuns(scheduleID: string, limit?: number): Promise<AutomationRun[]> {
    return listHansAutomationRuns(this.client, scheduleID, limit)
  }

  subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
    // First live subscriber of a principal starts that principal's global
    // stream (lazy, resilient). The stream inherits the caller's identity.
    const principal = currentHansUser() ?? ""
    if (!signal?.aborted) this.globalEventsFor(principal).ensureStarted()
    return this.events.subscribe(signal, () => this.stopGlobalEvents(principal))
  }

  private globalEventsFor(principal: string): HansGlobalEventsConsumer {
    let consumer = this.globalEvents.get(principal)
    if (consumer === undefined) {
      consumer = new HansGlobalEventsConsumer(
        this.client,
        (type, data) => this.events.emit(type, data),
        this.globalEventsOptions,
      )
      this.globalEvents.set(principal, consumer)
    }
    return consumer
  }

  private stopGlobalEvents(principal: string): void {
    const consumer = this.globalEvents.get(principal)
    if (consumer === undefined) return
    this.globalEvents.delete(principal)
    consumer.dispose()
  }

  private fetchAutomations(): Promise<unknown> {
    // Owner-scoped endpoint: one in-flight request per principal, or a
    // concurrent second user would receive the first user's answer (#99).
    const principal = currentHansUser() ?? ""
    const existing = this.automationsInFlight.get(principal)
    if (existing) return existing
    const request = this.client.requestJson<unknown>("GET", "/api/automations")
    this.automationsInFlight.set(principal, request)
    const clear = () => {
      if (this.automationsInFlight.get(principal) === request) {
        this.automationsInFlight.delete(principal)
      }
    }
    request.then(clear, clear)
    return request
  }
}
