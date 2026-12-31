import { createHash, randomUUID } from "node:crypto"
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { EVENT, type EventEnvelope, type Message, type SessionAttention, type SessionAttentionRequest } from "@openchat/contracts"

/** BFF-owned, account-private metadata. Never store message content or a host path. */
interface Row {
  version: 1
  generation: string
  revision: number
  assistantRevision: number
  readRevision: number
  manualUnread: boolean
  lastAssistant?: string
}

const initial = (): Row => ({ version: 1, generation: "initial", revision: 0, assistantRevision: 0, readRevision: 0, manualUnread: false })
const key = (value: string): string => createHash("sha256").update(value).digest("hex")
const safeRevision = (value: unknown): value is number => typeof value === "number" && Number.isSafeInteger(value) && value >= 0
const messageID = (value: unknown): value is string => typeof value === "string" && /^(?:msg_)?[1-9][0-9]{0,20}$/.test(value)
const serial = (value: string): bigint => BigInt(value.replace(/^msg_/, ""))

function validate(raw: unknown): Row {
  const row = raw as Partial<Row> | null
  if (!row || row.version !== 1 || typeof row.generation !== "string" || row.generation.length > 64 || !row.generation ||
    !safeRevision(row.revision) || !safeRevision(row.assistantRevision) || !safeRevision(row.readRevision) ||
    row.readRevision > row.assistantRevision || row.assistantRevision > row.revision ||
    typeof row.manualUnread !== "boolean" || (row.lastAssistant !== undefined && !messageID(row.lastAssistant))) {
    throw Error("Invalid attention metadata")
  }
  return row as Row
}

function publicState(row: Row): SessionAttention {
  const { generation, revision, assistantRevision, readRevision, manualUnread } = row
  return { generation, revision, assistantRevision, readRevision, manualUnread,
    unread: manualUnread || readRevision < assistantRevision }
}

/** One BFF process serializes each synchronous read/modify/atomic rename. */
export class SessionAttentionStore {
  constructor(private readonly root: string) {}

  private directory(principal: string): string { return join(this.root, key(principal)) }
  private path(principal: string, session: string): string { return join(this.directory(principal), `${key(session)}.json`) }

  private load(principal: string, session: string): Row {
    const path = this.path(principal, session)
    try {
      if (statSync(path).size > 4096) throw Error("Attention metadata too large")
      return validate(JSON.parse(readFileSync(path, "utf8")))
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return initial()
      throw error
    }
  }

  private save(principal: string, session: string, row: Row): void {
    const dir = this.directory(principal)
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    const path = this.path(principal, session)
    const temp = `${path}.${randomUUID()}.tmp`
    try {
      writeFileSync(temp, JSON.stringify(row), { mode: 0o600, flag: "wx" })
      renameSync(temp, path)
    } finally { rmSync(temp, { force: true }) }
  }

  private next(row: Row): void {
    if (row.revision >= Number.MAX_SAFE_INTEGER) throw Error("Attention revision exhausted")
    if (row.generation === "initial") row.generation = randomUUID()
    row.revision++
  }

  get(principal: string, session: string): SessionAttention { return publicState(this.load(principal, session)) }

  update(principal: string, session: string, request: SessionAttentionRequest): { state: SessionAttention; conflict: boolean; changed: boolean } {
    const row = this.load(principal, session)
    if (row.revision !== request.revision || row.generation !== request.generation) {
      return { state: publicState(row), conflict: true, changed: false }
    }
    const desired = request.action === "unread"
    if (row.manualUnread === desired && (desired || row.readRevision === row.assistantRevision)) {
      return { state: publicState(row), conflict: false, changed: false }
    }
    this.next(row)
    row.manualUnread = desired
    if (!desired) row.readRevision = row.assistantRevision
    this.save(principal, session, row)
    return { state: publicState(row), conflict: false, changed: true }
  }

  complete(principal: string, session: string, id: string): SessionAttention | undefined {
    if (!messageID(id)) return undefined
    const row = this.load(principal, session)
    // Hans message IDs are increasing integers, fake IDs are msg_<integer>.
    // Replayed or older completions cannot revive a read chat.
    if (row.lastAssistant !== undefined && serial(id) <= serial(row.lastAssistant)) return undefined
    this.next(row)
    row.assistantRevision = row.revision
    row.lastAssistant = id
    this.save(principal, session, row)
    return publicState(row)
  }

  remove(principal: string, session: string): void { rmSync(this.path(principal, session), { force: true }) }
  clearPrincipal(principal: string): void { rmSync(this.directory(principal), { recursive: true, force: true }) }
}

/** Only a completed visible assistant reply counts, not errors or tool status. */
export function completedAssistantID(event: EventEnvelope): string | undefined {
  if (event.type !== EVENT.messageCompleted || !messageID(event.data.messageID)) return undefined
  if (event.data.visibleAssistant === true) return event.data.messageID
  const message = event.data.message as Partial<Message> | undefined
  if (message?.role !== "assistant" || message.status !== "complete" || message.id !== event.data.messageID ||
    message.sessionID !== event.data.sessionID || !Array.isArray(message.parts)) return undefined
  return message.parts.some((part) => part?.type === "text" && typeof part.text === "string" && part.text.trim().length > 0) ? event.data.messageID : undefined
}

export function attentionEvent(sessionID: string, state: SessionAttention): EventEnvelope {
  return { id: randomUUID(), created: Date.now(), type: EVENT.sessionAttentionChanged, data: { sessionID, state } }
}
