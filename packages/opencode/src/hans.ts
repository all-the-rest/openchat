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
import type { Sanitize } from "./hans-sanitize"
import { BackendError } from "./errors"
import { HansClient, HansHttpError } from "./hans-client"
import type { FetchLike } from "./hans-client"
import { HansEvents } from "./hans-events"
import { HansRun } from "./hans-run"
import {
  asRecord,
  hansModelInfo,
  idText,
  normalizeAgents,
  normalizeMessages,
  normalizeSession,
  normalizeSessionList,
} from "./hans-normalize"
import {
  automationName,
  automationSessionLinks,
  isPromptAutomation,
  normalizeAutomation,
} from "./hans-schedules"
import { HansStubSurface } from "./hans-stubs"
import { runHansPrompt } from "./hans-turn"

export interface HansBackendOptions {
  baseUrl: string
  username: string
  password: string
  workspace: string
  /**
   * Operator-mirrored single Hans provider model id (hans.json provider.model)
   * used to synthesize the model catalogue until Hans exposes model selection.
   */
  model?: string
  /** Total deadline for non-stream requests incl. body reads. Default 30 s. */
  requestTimeoutMs?: number
  /** Idle deadline for turn streams; resets on every chunk/frame. Default 300 s. */
  streamIdleTimeoutMs?: number
  fetchImpl?: FetchLike
  now?: () => number
}

function requiredSession(
  raw: unknown,
  workspace: string,
  sanitize: Sanitize,
): SessionInfo {
  const session = normalizeSession(raw, workspace, sanitize)
  if (!session) {
    throw new BackendError("unavailable", "Hans backend returned an invalid session")
  }
  return session
}

/**
 * Adapter for a Hans server behind the existing ChatBackend port. Hans API
 * parity gaps throw `unsupported` and cite the matching all-the-rest/hans
 * issue; phase 1 is the core adapter only (#64).
 */
export class HansBackend extends HansStubSurface implements ChatBackend {
  private readonly client: HansClient
  private readonly workspace: string
  private readonly now: () => number
  private readonly model?: string
  private readonly events: HansEvents
  private readonly activeRuns = new Map<string, HansRun>()
  private readonly sessionAgents = new Map<string, string>()
  private automationsInFlight?: Promise<unknown>
  private commandCounter = 0

  constructor(options: HansBackendOptions) {
    super()
    this.client = new HansClient({
      baseUrl: options.baseUrl,
      username: options.username,
      password: options.password,
      requestTimeoutMs: options.requestTimeoutMs,
      streamIdleTimeoutMs: options.streamIdleTimeoutMs,
      fetchImpl: options.fetchImpl,
    })
    this.workspace = options.workspace
    this.now = options.now ?? (() => Date.now())
    const model = options.model?.trim()
    this.model = model && model.length > 0 ? model : undefined
    this.events = new HansEvents(this.now)
  }

  private trackSession(
    raw: unknown,
    fallbackID?: string,
    fallbackAgent?: string,
  ): void {
    const record = asRecord(raw)
    const id = idText(record?.id) ?? fallbackID
    const rawAgent = typeof record?.agent === "string" ? record.agent : undefined
    const agent = rawAgent ?? fallbackAgent
    if (id && agent && agent.length > 0) this.sessionAgents.set(id, agent)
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
      for (const item of data) this.trackSession(item)
    }
    return normalizeSessionList(data, this.workspace, this.client.sanitize)
  }

  async createSession(input: CreateSessionInput): Promise<SessionInfo> {
    // Hans owns its workspace per service user; `directory` and `model` have no
    // API fields and are not forwarded (models: Hans #53).
    const body: Record<string, unknown> = {}
    if (input.title !== undefined) body.title = input.title
    if (input.agent !== undefined) body.agent = input.agent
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

  async prompt(sessionID: string, input: PromptInput): Promise<PromptResult> {
    return runHansPrompt(
      {
        client: this.client,
        events: this.events,
        model: this.model,
        activeRuns: this.activeRuns,
        sessionAgents: this.sessionAgents,
        nextCommandID: () => `hans-command-${(this.commandCounter += 1)}`,
        now: this.now,
        onSessionRead: (raw, fallbackID) => this.trackSession(raw, fallbackID),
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
    return this.model ? [hansModelInfo(this.model)] : []
  }

  async hostDefaultModel(): Promise<ModelInfo | null> {
    return this.model ? hansModelInfo(this.model) : null
  }

  async listAgents(): Promise<AgentInfo[]> {
    const body = await this.client.requestJson<unknown>("GET", "/api/agents")
    return normalizeAgents(asRecord(body)?.data, this.client.sanitize)
  }

  async sessionContext(sessionID: string): Promise<SessionContext> {
    const body = await this.client.requestJson<unknown>("GET", "/api/sessions")
    const rows = asRecord(body)?.data
    const found = Array.isArray(rows)
      ? rows.find((item) => idText(asRecord(item)?.id) === sessionID)
      : undefined
    if (!found) {
      throw new BackendError("not_found", "Session not found on Hans backend")
    }
    this.trackSession(found, sessionID)
    // Cheap list probe: Hans reports no token usage yet (hans#54); activity
    // is adapter-local run state rather than a session detail read.
    return { usage: null, streaming: this.activeRuns.has(sessionID) }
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
