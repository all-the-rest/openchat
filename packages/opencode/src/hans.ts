import { scheduleEndsMillis } from "@openchat/contracts"
import type {
  AgentInfo,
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
} from "./index"
import { truncateChars, type Sanitize } from "./hans-sanitize"
import { BackendError } from "./errors"
import { HansClient, HansHttpError } from "./hans-client"
import type { FetchLike } from "./hans-client"
import { HansEvents } from "./hans-events"
import { HansGlobalEventsConsumer } from "./hans-global-events"
import type { HansGlobalEventsDelay } from "./hans-global-events"
import { HansModelCatalogue } from "./hans-models"
import { HansPhase3Surface } from "./hans-phase3"
import { HansRun } from "./hans-run"
import {
  forkBeforeMessageId,
  normalizeSessionContext,
} from "./hans-phase3"
import {
  asRecord,
  idText,
  normalizeAgents,
  normalizeMessages,
  normalizeSession,
  normalizeSessionList,
  MAX_SESSION_LIST,
} from "./hans-normalize"
import {
  automationName,
  automationSessionLinks,
  isPromptAutomation,
  normalizeAutomation,
} from "./hans-schedules"
import { runHansPrompt } from "./hans-turn"

export interface HansBackendOptions {
  baseUrl: string
  username: string
  password: string
  workspace: string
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
  private readonly catalogue: HansModelCatalogue
  private readonly events: HansEvents
  private readonly globalEvents: HansGlobalEventsConsumer
  private readonly activeRuns = new Map<string, HansRun>()
  private readonly acceptedRuns = new Set<string>()
  private readonly sessionAgents = new Map<string, string>()
  private automationsInFlight?: Promise<unknown>
  private commandCounter = 0

  constructor(options: HansBackendOptions) {
    const client = new HansClient({
      baseUrl: options.baseUrl,
      username: options.username,
      password: options.password,
      requestTimeoutMs: options.requestTimeoutMs,
      streamIdleTimeoutMs: options.streamIdleTimeoutMs,
      fetchImpl: options.fetchImpl,
    })
    const now = options.now ?? (() => Date.now())
    const events = new HansEvents(now)
    super(client, options.workspace, (type, data) => events.emit(type, data))
    this.now = now
    const model = options.model?.trim()
    this.model = model && model.length > 0 ? model : undefined
    this.catalogue = new HansModelCatalogue(this.client, this.model)
    this.events = events
    this.globalEvents = new HansGlobalEventsConsumer(
      client,
      (type, data) => events.emit(type, data),
      {
        delay: options.globalEventsDelay,
        random: options.globalEventsRandom,
        now: options.globalEventsNow,
      },
    )
  }

  dispose(): void { this.globalEvents.dispose() } // server shutdown (app.stop) calls this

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

  async listSessions(): Promise<SessionInfo[]> {
    const body = await this.client.requestJson<unknown>("GET", "/api/sessions")
    const data = asRecord(body)?.data
    if (Array.isArray(data)) {
      for (const item of data.slice(0, MAX_SESSION_LIST)) this.trackSession(item)
    }
    return normalizeSessionList(data, this.workspace, this.client.sanitize)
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
    const body = await this.automationCall(() => this.fetchAutomations())
    const data = asRecord(body)?.data
    if (!Array.isArray(data)) return []
    const schedules: Schedule[] = []
    for (const item of data) {
      const row = asRecord(item)
      if (
        !row ||
        !automationSessionLinks(row).includes(sessionID) ||
        !isPromptAutomation(item)
      ) {
        continue
      }
      const schedule = normalizeAutomation(item, sessionID, this.client.sanitize)
      if (schedule) {
        schedule.sessionID = this.client.sanitize(sessionID)
        schedules.push(schedule)
      }
    }
    return schedules
  }

  async createSchedule(input: CreateScheduleInput): Promise<Schedule> {
    const endsMs = scheduleEndsMillis(input.ends, this.now())
    if (endsMs === undefined) {
      throw new BackendError("invalid", "A schedule needs a resolvable end condition")
    }
    const name = automationName(input.prompt)
    const raw = await this.automationCall(() =>
      this.client.requestJson<unknown>("POST", "/api/automations", {
        name,
        sessionId: input.sessionID,
        trigger: { type: "at", at: new Date(endsMs).toISOString() },
        action: { type: "prompt", prompt: input.prompt },
      }),
    )
    return this.requiredSchedule(raw, input.sessionID)
  }

  async pauseSchedule(id: string): Promise<Schedule> {
    const raw = await this.automationCall(() =>
      this.client.requestJson<unknown>(
        "POST",
        `/api/automations/${encodeURIComponent(id)}/pause`,
      ),
    )
    return this.requiredSchedule(raw)
  }

  async resumeSchedule(id: string): Promise<Schedule> {
    const raw = await this.automationCall(() =>
      this.client.requestJson<unknown>(
        "POST",
        `/api/automations/${encodeURIComponent(id)}/resume`,
      ),
    )
    return this.requiredSchedule(raw)
  }

  async deleteSchedule(id: string): Promise<void> {
    await this.automationCall(() =>
      this.client.requestJson<unknown>(
        "DELETE",
        `/api/automations/${encodeURIComponent(id)}`,
      ),
    )
  }

  subscribe(signal?: AbortSignal): AsyncIterable<EventEnvelope> {
    // First live subscriber starts the one global stream (lazy, resilient).
    if (!signal?.aborted) this.globalEvents.ensureStarted()
    return this.events.subscribe(signal)
  }

  private fetchAutomations(): Promise<unknown> {
    const existing = this.automationsInFlight
    if (existing) return existing
    const request = this.client.requestJson<unknown>("GET", "/api/automations")
    this.automationsInFlight = request
    const clear = () => {
      if (this.automationsInFlight === request) this.automationsInFlight = undefined
    }
    request.then(clear, clear)
    return request
  }

  private async automationCall<T>(run: () => Promise<T>): Promise<T> {
    try {
      return await run()
    } catch (error) {
      if (error instanceof HansHttpError && error.status === 403) {
        throw new BackendError("unsupported", "Hans automations are disabled")
      }
      throw error
    }
  }

  private requiredSchedule(raw: unknown, fallbackSessionID = ""): Schedule {
    const schedule = normalizeAutomation(
      raw,
      fallbackSessionID,
      this.client.sanitize,
    )
    if (!schedule) {
      throw new BackendError("unavailable", "Hans backend returned an invalid schedule")
    }
    return schedule
  }
}
