import { messageSchema, partSchema, type Message, type Part } from "@openchat/contracts"
import { ApiError, request } from "../api/transport"
import { mergeWhileLoading } from "./transcript-merge"

export type PageError = "failed" | "access" | "oversize" | "unsupported"
export interface MessagePage {
  messages: Message[]
  nextBefore: string | null
}

export function pageError(error: unknown): PageError {
  if (error instanceof ApiError) {
    if ([401, 403, 404].includes(error.status)) return "access"
    if (error.status === 413) return "oversize"
    if (error.status === 501) return "unsupported"
  }
  return "failed"
}

export function parseMessagePage(raw: unknown, sessionID: string): MessagePage {
  if (!raw || typeof raw !== "object") throw new Error("Invalid transcript page")
  const value = raw as { messages?: unknown; nextBefore?: unknown }
  if (!Array.isArray(value.messages)) throw new Error("Invalid transcript page")
  const next = value.nextBefore
  if (next !== null && (typeof next !== "string" || !next || next.length > 200 || /[\s\x00-\x20\x7f]/.test(next))) {
    throw new Error("Invalid transcript cursor")
  }
  const ids = new Set<string>()
  const messages = value.messages.map(row => {
    if (!row || typeof row !== "object" || !Array.isArray(row.parts)) throw new Error("Invalid transcript message")
    const parsed = messageSchema.safeParse({ ...row, parts: [] })
    if (!parsed.success || parsed.data.sessionID !== sessionID || !parsed.data.id || ids.has(parsed.data.id)) {
      throw new Error("Invalid transcript message")
    }
    const parts: Part[] = row.parts.map((part: unknown) => {
      const known = partSchema.safeParse(part)
      if (known.success) return known.data
      if (!part || typeof part !== "object") throw new Error("Invalid transcript part")
      const candidate = part as { type?: unknown; id?: unknown }
      if (typeof candidate.type !== "string" || !candidate.type || typeof candidate.id !== "string" || !candidate.id ||
          ["text", "reasoning", "tool", "error", "artifact"].includes(candidate.type)) throw new Error("Invalid transcript part")
      // The old React renderer already has a localized unknown-part fallback.
      // Keep only type and identity for that branch, never the unknown payload.
      return { type: candidate.type, id: candidate.id } as unknown as Part
    })
    ids.add(parsed.data.id)
    return { ...parsed.data, parts }
  })
  return { messages, nextBefore: next }
}

export async function listMessagePage(sessionID: string, before?: string): Promise<MessagePage> {
  let limit = 20
  for (;;) {
    const params = new URLSearchParams({ limit: String(limit) })
    if (before !== undefined) params.set("before", before)
    try {
      const raw = await request<unknown>(`/api/sessions/${encodeURIComponent(sessionID)}/messages/page?${params}`)
      const page = parseMessagePage(raw, sessionID)
      if (before !== undefined && page.nextBefore === before) throw new Error("Invalid transcript cursor")
      return page
    } catch (error) {
      // Retry fewer complete turns, never an unbounded full-history read.
      if (pageError(error) !== "oversize" || limit === 1) throw error
      limit = Math.max(1, Math.floor(limit / 2))
    }
  }
}

export function olderPrefix(before: readonly Message[], latest: readonly Message[]): Set<string> | null {
  const first = latest[0]
  if (!first) return null
  const index = before.findIndex(message => message.id === first.id)
  return index > 0 ? new Set(before.slice(0, index).map(message => message.id)) : null
}

export function reconcilePage(
  before: readonly Message[], current: readonly Message[], latest: readonly Message[],
  prefix: ReadonlySet<string> | null,
): Message[] {
  const loaded = [...current.filter(message => prefix?.has(message.id)), ...latest]
  const loadedIDs = new Set(loaded.map(message => message.id))
  const oldIDs = new Set(before.map(message => message.id))
  return mergeWhileLoading(before, current.filter(message => loadedIDs.has(message.id) || !oldIDs.has(message.id)), loaded)
}

export function prependPage(current: readonly Message[], older: readonly Message[]): Message[] {
  const ids = new Set(current.map(message => message.id))
  return [...older.filter(message => !ids.has(message.id)), ...current]
}
