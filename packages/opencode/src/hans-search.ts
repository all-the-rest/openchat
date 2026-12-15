import type { SearchHit, SearchSource } from "@openchat/contracts"
import { asRecord, idText } from "./hans-normalize"
import { truncateChars, type Sanitize } from "./hans-sanitize"
import type { SearchOutcome } from "./index"

/** Hans searches only workspace files and chat rows; web/apps stay absent. */
export const HANS_SEARCH_SOURCES: readonly SearchSource[] = ["chats", "workspace"]

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function cleanText(value: unknown, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value).replace(/\s+/g, " ").trim()
  return clean.length > 0 ? clean : undefined
}

function snippetOf(value: unknown, sanitize: Sanitize): string | undefined {
  const clean = cleanText(value, sanitize)
  if (clean === undefined) return undefined
  return clean.length > 200 ? `${clean.slice(0, 200)}…` : clean
}

/** Hans caps each search source at 200 rows; mirror that bound defensively. */
const MAX_SEARCH_ROWS = 200
/** Workspace paths stay usable as titles/ids; bound any upstream outlier. */
const MAX_PATH = 1000

function boundedPath(value: unknown, sanitize: Sanitize): string | undefined {
  const clean = cleanText(value, sanitize)
  if (clean === undefined) return undefined
  return truncateChars(clean, MAX_PATH)
}

/**
 * Maps `POST /api/search` `{workspace:[{path,line,snippet}], chats:[
 * {sessionId,messageId,role,snippet}], truncated}` onto `SearchOutcome`.
 * Hans hits carry no session title, so a chat hit's title is the sanitized
 * session id; workspace ids include the line so two matching lines of one file
 * are not deduplicated by the BFF. `role` and `line` have no contract fields.
 */
export function normalizeSearchOutcome(raw: unknown, sanitize: Sanitize): SearchOutcome {
  const body = asRecord(raw) ?? {}
  const hits: SearchHit[] = []
  const workspaceRows = Array.isArray(body.workspace) ? body.workspace : []
  workspaceRows.slice(0, MAX_SEARCH_ROWS).forEach((item, index) => {
    const record = asRecord(item)
    if (!record) return
    const path = boundedPath(record.path, sanitize)
    if (path === undefined) return
    const line = finiteNumber(record.line)
    const id = sanitize(`file-${path}:${line !== undefined ? Math.floor(line) : index}`)
    const hit: SearchHit = { source: "workspace", id, title: path, path }
    const snippet = snippetOf(record.snippet, sanitize)
    if (snippet !== undefined) hit.snippet = snippet
    hits.push(hit)
  })
  const chatRows = Array.isArray(body.chats) ? body.chats : []
  chatRows.slice(0, MAX_SEARCH_ROWS).forEach((item, index) => {
    const record = asRecord(item)
    if (!record) return
    const rawSession = idText(record.sessionId) ?? idText(record.session_id)
    if (!rawSession) return
    const sessionID = sanitize(rawSession)
    if (!sessionID) return
    const rawMessage = idText(record.messageId) ?? idText(record.message_id)
    const messageID = rawMessage ? sanitize(rawMessage) : undefined
    const id = sanitize(
      `chat-${sessionID}-${messageID ?? index}-${index}`,
    )
    const hit: SearchHit = {
      source: "chats",
      id,
      title: sessionID,
      sessionID,
    }
    if (messageID) hit.messageID = messageID
    const snippet = snippetOf(record.snippet, sanitize)
    if (snippet !== undefined) hit.snippet = snippet
    hits.push(hit)
  })
  return {
    available: [...HANS_SEARCH_SOURCES],
    hits,
    failed: [],
  }
}
