import type {
  CompactionOutcome,
  GoogleCallbackExchange,
  GoogleLoginUrl,
  GoogleStatus,
  InboxEntry,
  SessionHandoff,
} from "@openchat/contracts"
import type { CompactOptions } from "./index"
import { BackendError } from "./errors"
import { asRecord, boundedId, idText } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"
import { listHansSessionHandoffs, markHansHandoffHandled } from "./hans-policy"
import {
  disconnectHansGoogle,
  exchangeHansGoogleCallback,
  getHansGoogleLoginUrl,
  getHansGoogleStatus,
} from "./hans-google"
import { HansPhase2Surface } from "./hans-phase2"

/**
 * Inbox text is bounded to 128 * 1024 UTF-16 code units (a character bound,
 * not a UTF-8 byte claim). Oversized text is sliced to MAX - 1 units so the
 * appended ellipsis still fits within the cap.
 */
const MAX_INBOX_TEXT = 128 * 1024

/**
 * Phase-3 session surfaces wired to the landed Hans routes: manual
 * compaction (#54), inbox list/cancel (#57) and session handoffs. Session
 * lifecycle writes (pin/archive flags, pause/resume) live in the session
 * domain (`hans-sessions.ts`, delegated to by the facade) and automation
 * schedules/runs in `hans-schedules.ts`; both ride the same protected
 * client/workspace as every other surface.
 */
export class HansPhase3Surface extends HansPhase2Surface {
  async getAdminDefaultModel(): Promise<{ modelId: string | null }> {
    const raw = asRecord(await this.client.requestJson<unknown>("GET", "/api/admin/models/default"))
    const modelId = raw?.modelId
    if (modelId === null) return { modelId }
    if (typeof modelId !== "string" || !boundedId(modelId) || this.client.sanitize(modelId) !== modelId) {
      throw new BackendError("unavailable", "Invalid host default response")
    }
    return { modelId }
  }

  async setAdminDefaultModel(modelId: string): Promise<{ modelId: string }> {
    const raw = asRecord(await this.client.requestJson<unknown>("PUT", "/api/admin/models/default", { modelId }))
    if (raw?.modelId !== modelId || this.client.sanitize(modelId) !== modelId) {
      throw new BackendError("unavailable", "Invalid host default response")
    }
    return { modelId }
  }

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

  async listSessionHandoffs(sessionID: string): Promise<SessionHandoff[]> {
    return listHansSessionHandoffs(this.client, sessionID)
  }

  async markHandoffHandled(sessionID: string, handoffID: string): Promise<void> {
    await markHansHandoffHandled(this.client, sessionID, handoffID)
  }

  /** Google connect (#87): Hans-owned OAuth surface, `unsupported` until
   * hans#85 lands its routes (see `hans-google.ts`). */
  async googleStatus(): Promise<GoogleStatus> {
    return getHansGoogleStatus(this.client)
  }

  async googleLoginUrl(_options?: { redirectUri?: string }): Promise<GoogleLoginUrl> {
    return getHansGoogleLoginUrl(this.client)
  }

  async exchangeGoogleCallback(input: GoogleCallbackExchange): Promise<void> {
    await exchangeHansGoogleCallback(this.client, input)
  }

  async disconnectGoogle(): Promise<void> {
    await disconnectHansGoogle(this.client)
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
