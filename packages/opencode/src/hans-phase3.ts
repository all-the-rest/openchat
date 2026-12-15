import type {
  AutomationRun,
  CompactionOutcome,
  InboxEntry,
  SessionContext,
  SessionHandoff,
  SessionInfo,
} from "@openchat/contracts"
import type { CompactOptions, PromptResult, SessionFlags } from "./index"
import { BackendError } from "./errors"
import { HansHttpError } from "./hans-client"
import { asRecord, idText, normalizeSession, normalizeTokenUsage } from "./hans-normalize"
import type { Sanitize } from "./hans-sanitize"
import { listHansSessionHandoffs, markHansHandoffHandled, requirePathID } from "./hans-policy"
import { clampAutomationRunLimit, normalizeAutomationRuns } from "./hans-schedules"
import { HansPhase2Surface } from "./hans-phase2"

/** Contract ids stay bounded; malformed overlong ids are skipped fail-closed. */
const MAX_ID = 200
/**
 * Inbox text is bounded to 128 * 1024 UTF-16 code units (a character bound,
 * not a UTF-8 byte claim). Oversized text is sliced to MAX - 1 units so the
 * appended ellipsis still fits within the cap.
 */
const MAX_INBOX_TEXT = 128 * 1024

/**
 * Phase-3 session surfaces wired to the landed Hans routes: context read and
 * manual compaction (#54), inbox list/cancel (#57), the queued-prompt reply,
 * pin/archive flags (#80) and automation run history (#77). The last two live
 * here (not on `HansBackend`) so the facade stays within its file budget;
 * both ride the same protected client/workspace as every other surface.
 */
export class HansPhase3Surface extends HansPhase2Surface {
  async compact(
    sessionID: string,
    options: CompactOptions = {},
  ): Promise<CompactionOutcome> {
    const raw = await this.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionID)}/compact`,
      compactRequestBody(options),
    )
    return normalizeCompactionOutcome(raw, this.client.sanitize)
  }

  async listInbox(sessionID: string): Promise<InboxEntry[]> {
    const raw = await this.client.requestJson<unknown>(
      "GET",
      `/api/sessions/${encodeURIComponent(sessionID)}/inbox`,
    )
    return normalizeInbox(raw, sessionID, this.client.sanitize)
  }

  async cancelQueued(sessionID: string, messageID: string): Promise<void> {
    await this.client.requestJson<unknown>(
      "DELETE",
      `/api/sessions/${encodeURIComponent(sessionID)}/inbox/${encodeURIComponent(messageID)}`,
    )
  }

  /**
   * PATCHes only the flags the caller set; Hans rejects unknown fields and
   * non-boolean values with its fixed 400, which the client maps to
   * `invalid`. The response row is normalized like every session read. Agent
   * tracking stays with the prompt/list paths: a flags write cannot change
   * the session's agent, so there is nothing new to learn from its response.
   */
  async setSessionFlags(sessionID: string, flags: SessionFlags): Promise<SessionInfo> {
    const body: Record<string, unknown> = {}
    if (flags.pinned !== undefined) body.pinned = flags.pinned
    if (flags.archived !== undefined) body.archived = flags.archived
    if (Object.keys(body).length === 0) {
      throw new BackendError("invalid", "At least one of pinned or archived is required")
    }
    const raw = await this.client.requestJson<unknown>(
      "PATCH",
      `/api/sessions/${encodeURIComponent(sessionID)}`,
      body,
    )
    const session = normalizeSession(raw, this.workspace, this.client.sanitize)
    if (!session) {
      throw new BackendError("unavailable", "Hans backend returned an invalid session")
    }
    return session
  }

  /**
   * Pause/resume (#65): Hans takes an empty object body (any field is a
   * strict 400) and answers the session row; both directions are idempotent
   * on the host. While paused, Hans refuses new turns with its fixed 409,
   * which the client already maps to `conflict` ("session is paused").
   */
  async pauseSession(sessionID: string): Promise<SessionInfo> {
    return this.sessionPausedCall(sessionID, "pause")
  }

  async resumeSession(sessionID: string): Promise<SessionInfo> {
    return this.sessionPausedCall(sessionID, "resume")
  }

  private async sessionPausedCall(
    sessionID: string,
    action: "pause" | "resume",
  ): Promise<SessionInfo> {
    // Dot-segment/empty ids are rejected before interpolation: `".."` would
    // collapse the path onto `/api/pause` instead of one session's pause.
    const sessionPath = requirePathID(sessionID, "A session id is required")
    const raw = await this.client.requestJson<unknown>(
      "POST",
      `/api/sessions/${encodeURIComponent(sessionPath)}/${action}`,
      {},
    )
    const session = normalizeSession(raw, this.workspace, this.client.sanitize)
    if (!session) {
      throw new BackendError("unavailable", "Hans backend returned an invalid session")
    }
    return session
  }

  async listSessionHandoffs(sessionID: string): Promise<SessionHandoff[]> {
    return listHansSessionHandoffs(this.client, sessionID)
  }

  async markHandoffHandled(sessionID: string, handoffID: string): Promise<void> {
    await markHansHandoffHandled(this.client, sessionID, handoffID)
  }

  /**
   * Automation run history. The 403-disabled mapping mirrors `HansBackend`'s
   * schedule calls (a private there, unreachable from this parent surface);
   * unknown automations stay the client's mapped `not_found`.
   */
  async listAutomationRuns(scheduleID: string, limit?: number): Promise<AutomationRun[]> {
    const clamped = clampAutomationRunLimit(limit)
    let body: unknown
    try {
      body = await this.client.requestJson<unknown>(
        "GET",
        `/api/automations/${encodeURIComponent(scheduleID)}/runs?limit=${clamped}`,
      )
    } catch (error) {
      if (error instanceof HansHttpError && error.status === 403) {
        throw new BackendError("unsupported", "Hans automations are disabled")
      }
      throw error
    }
    return normalizeAutomationRuns(asRecord(body)?.data, this.client.sanitize, clamped)
  }
}

/**
 * Maps the contract options onto Hans' strict compact body. `id` is the
 * idempotency key the contract documents; `reason` is accepted by Hans (which
 * currently records no reason itself by design). `waitMs` is dropped: Hans
 * compacts synchronously and already returns the terminal outcome, so there is
 * no accepted-then-wait phase to model.
 */
export function compactRequestBody(
  options: CompactOptions = {},
): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (options.id !== undefined) body.idempotencyKey = options.id
  if (options.reason !== undefined) body.reason = options.reason
  return body
}

export function normalizeCompactionOutcome(
  raw: unknown,
  sanitize: Sanitize,
): CompactionOutcome {
  const record = asRecord(raw)
  const rawId = record && record.status === "compacted" ? idText(record.id) : undefined
  const id = rawId ? sanitize(rawId) : ""
  if (!id) {
    throw new BackendError(
      "unavailable",
      "Hans backend returned an invalid compaction outcome",
    )
  }
  const outcome: CompactionOutcome = { status: "ended", id }
  if (typeof record?.summary === "string") {
    const summary = sanitize(record.summary)
    if (summary.length > 0) outcome.summary = summary
  }
  return outcome
}

/**
 * Hans context read mapped to the two-field contract. The host's `streaming`
 * flag (Hans `agent.is_busy`) or the adapter's local active run marks the
 * session busy; non-boolean host values are treated as false.
 */
export function normalizeSessionContext(
  raw: unknown,
  localStreaming: boolean,
): SessionContext {
  const record = asRecord(raw)
  const hostStreaming =
    typeof record?.streaming === "boolean" ? record.streaming : false
  return {
    usage: normalizeTokenUsage(record?.usage),
    streaming: hostStreaming || localStreaming,
  }
}

/** Validates the contract's string boundary into Hans' positive integer id. */
export function forkBeforeMessageId(beforeMessageID: string): number {
  const trimmed = beforeMessageID.trim()
  const parsed = /^\d+$/.test(trimmed) ? Number(trimmed) : Number.NaN
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new BackendError(
      "invalid",
      "Hans fork boundaries must be positive integer message ids",
    )
  }
  return parsed
}

function boundedId(value: string): string | undefined {
  if (value.length === 0 || value.length > MAX_ID) return undefined
  return value
}

function boundedText(value: string): string {
  if (value.length <= MAX_INBOX_TEXT) return value
  return `${value.slice(0, MAX_INBOX_TEXT - 1)}…`
}

export function normalizeInbox(
  raw: unknown,
  sessionID: string,
  sanitize: Sanitize,
): InboxEntry[] {
  const rows = asRecord(raw)?.data
  if (!Array.isArray(rows)) return []
  const outSessionID = sanitize(sessionID)
  const entries: InboxEntry[] = []
  for (const item of rows) {
    const record = asRecord(item)
    if (!record) continue
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = boundedId(sanitize(rawId))
    if (!id) continue
    const text = boundedText(
      typeof record.text === "string" ? sanitize(record.text) : "",
    )
    const created =
      typeof record.createdAt === "number" && Number.isFinite(record.createdAt)
        ? record.createdAt
        : 0
    entries.push({
      id,
      sessionID: outSessionID,
      kind: "user",
      text,
      delivery: "queue",
      created,
    })
  }
  return entries
}

export function normalizeQueuedPrompt(
  raw: unknown,
  sanitize: Sanitize,
): PromptResult {
  const record = asRecord(raw)
  const rawId =
    record && record.status === "queued" ? idText(record.id) : undefined
  const id = rawId ? boundedId(sanitize(rawId)) : undefined
  if (!id) {
    throw new BackendError(
      "unavailable",
      "Hans backend returned an invalid queue response",
    )
  }
  return { messageID: id, queued: true }
}
