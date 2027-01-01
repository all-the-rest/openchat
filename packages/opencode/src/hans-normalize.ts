import type {
  AgentInfo,
  Message,
  ModelInfo,
  Part,
  SessionInfo,
  TokenUsage,
  ToolPart,
} from "@openchat/contracts"
import { textPartID } from "./part-ids"
import { readHansGeneratedOutput } from "./hans-generated-output"
import { asRecord, finiteNumber, idText, stringValue } from "./hans-records"
import { identitySanitize, sanitizeDeep, type Sanitize } from "./hans-sanitize"

/**
 * Maps a Hans `TokenUsage` payload only when every counter the contract
 * requires was reported. Hans' consumer shape omits unreported fields; the
 * contract has no optional counters, so an incomplete or malformed report is
 * `null` (not reported) instead of invented zeroes. An all-zero report is also
 * omitted, matching the hosts' "zero tokens is no report" rule.
 */
export function normalizeTokenUsage(value: unknown): TokenUsage | null {
  const record = asRecord(value)
  if (!record) return null
  const cache = asRecord(record.cache)
  if (!cache) return null
  const read = finiteNumber(cache.read)
  const write = finiteNumber(cache.write)
  const input = finiteNumber(record.input)
  const output = finiteNumber(record.output)
  const reasoning = finiteNumber(record.reasoning)
  const counters = [input, output, reasoning, read, write]
  if (
    counters.some(
      (count) => count === undefined || count < 0 || !Number.isInteger(count),
    )
  ) {
    return null
  }
  const total = (input ?? 0) + (output ?? 0) + (reasoning ?? 0) + (read ?? 0) + (write ?? 0)
  if (total === 0) return null
  return {
    input: input!,
    output: output!,
    reasoning: reasoning!,
    cache: { read: read!, write: write! },
  }
}

/** Mirrors `JSON.stringify(arguments)` without throwing on unexpected values. */
export function serializeArguments(value: unknown): string {
  try {
    const text = JSON.stringify(value)
    return typeof text === "string" ? text : ""
  } catch {
    return ""
  }
}

/**
 * Since Hans v0.9.2 the persisted tool row carries the result flag as `ok`
 * (hans#74), and the transcript prefers it. Legacy/non-tool rows without the
 * flag fall back to the content heuristic: `agent.rs` formats every failed
 * tool result as `Error: {error}` (including the rate-limit message), so a
 * trimmed leading `Error:` marks a persisted error. The heuristic alone would
 * misclassify a successful tool whose output literally starts with `Error: `.
 */
export function hansToolOutputIsError(content: string): boolean {
  return /^Error:\s/.test(content.trimStart())
}

export function normalizeSession(
  raw: unknown,
  workspace: string,
  sanitize: Sanitize = identitySanitize,
): SessionInfo | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawId = idText(record.id)
  if (!rawId) return null
  // Output ids are sanitized fail-closed; changing an id that held a secret
  // is intentional while internal maps still key on raw ids.
  const id = sanitize(rawId)
  if (!id) return null
  const created = finiteNumber(record.created_at) ?? finiteNumber(record.createdAt) ?? 0
  const updated = finiteNumber(record.updated_at) ?? finiteNumber(record.updatedAt) ?? created
  const session: SessionInfo = {
    id,
    title: sanitize(stringValue(record.title) ?? ""),
    directory: workspace,
    created,
    updated,
    // Hans session rows always carry the flags as booleans; anything else
    // (older rows, malformed payloads) reads as not set.
    pinned: record.pinned === true,
    archived: record.archived === true,
    paused: record.paused === true,
  }
  // A fork carries branch markers instead of a subagent parent; the fork
  // marker wins so a branch is never grouped or labelled as a subagent chat.
  const rawBranch = idText(record.branchOf) ?? idText(record.forkOf)
  const branch = rawBranch ? sanitize(rawBranch) : undefined
  if (branch) {
    session.branchOf = branch
    const rawBefore =
      idText(record.branchBefore) ?? idText(record.forkBeforeMessageId)
    const before = rawBefore ? sanitize(rawBefore) : undefined
    if (before) session.branchBefore = before
  } else {
    const rawParent = idText(record.parentId) ?? idText(record.parent_id)
    const parent = rawParent ? sanitize(rawParent) : undefined
    if (parent) session.parentID = parent
  }
  // Hans session payloads currently carry no usage, but a complete report is
  // mapped truthfully when present; incomplete reports stay absent.
  const usage = normalizeTokenUsage(record.usage)
  if (usage) session.usage = usage
  return session
}

/** Hans lists sessions without a cap; 1000 rows is a generous page bound. */
export const MAX_SESSION_LIST = 1000

export function normalizeSessionList(
  raw: unknown,
  workspace: string,
  sanitize: Sanitize = identitySanitize,
): SessionInfo[] {
  if (!Array.isArray(raw)) return []
  const sessions: SessionInfo[] = []
  for (const item of raw.slice(0, MAX_SESSION_LIST)) {
    const session = normalizeSession(item, workspace, sanitize)
    if (session) sessions.push(session)
  }
  return sessions
}

function toolStatusFromContent(content: string): "success" | "error" {
  return hansToolOutputIsError(content) ? "error" : "success"
}

function applyToolResult(
  part: ToolPart,
  content: string,
  endedAt: number,
  ok?: boolean,
): void {
  const status = ok === undefined ? toolStatusFromContent(content) : ok ? "success" : "error"
  part.status = status
  if (status === "error") {
    part.error = content
    delete part.output
  } else {
    part.output = content
    delete part.error
  }
  part.endedAt = endedAt
}

/**
 * Maps Hans message rows onto the transcript contract. A `user` row always
 * carries one text part (empty content included, matching live-normalize);
 * assistant text is emitted only when non-empty. Each `tool_calls` entry
 * becomes one ToolPart, and a later `tool` row pairs by `tool_call_id` to fill
 * that part's output/error and completion time. Unmatched tool rows are
 * appended to the most recent assistant message; rows before any assistant
 * are dropped because no message owns them. `ui` rows are Hans UI-block JSON
 * and map to an assistant text part when non-empty; empty UI rows and roles
 * outside the transcript contract (`command`, `note`, unknown) are skipped.
 */
export function normalizeMessages(
  raw: unknown,
  sessionID: string,
  sanitize: Sanitize = identitySanitize,
): Message[] {
  if (!Array.isArray(raw)) return []
  const messages: Message[] = []
  const toolParts = new Map<string, ToolPart>()
  let lastAssistant: Message | undefined
  let orphanIndex = 0
  const outSessionID = sanitize(sessionID)

  for (const entry of raw) {
    const record = asRecord(entry)
    if (!record) continue
    const role = stringValue(record.role) ?? ""
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = sanitize(rawId)
    if (!id) continue
    const content = sanitize(stringValue(record.content) ?? "")
    const created = finiteNumber(record.created_at) ?? finiteNumber(record.createdAt) ?? 0

    if (role === "user") {
      messages.push({
        id,
        sessionID: outSessionID,
        role: "user",
        parts: [{ type: "text", id: sanitize(`${rawId}_text`), text: content }],
        created,
        status: "complete",
      })
      continue
    }

    if (role === "assistant") {
      const parts: Part[] = []
      if (content.length > 0) {
        parts.push({
          type: "text",
          id: sanitize(textPartID(rawId, "text", 0)),
          text: content,
        })
      }
      const callsRaw = Array.isArray(record.tool_calls)
        ? record.tool_calls
        : Array.isArray(record.toolCalls)
          ? record.toolCalls
          : []
      callsRaw.forEach((rawCall, index) => {
        const call = asRecord(rawCall)
        const rawCallID = (call ? idText(call.id) : undefined) ?? `call_${rawId}_${index}`
        const callID = sanitize(rawCallID)
        const rawName =
          call && typeof call.name === "string" && call.name.length > 0
            ? call.name
            : "tool"
        const part: ToolPart = {
          type: "tool",
          id: callID,
          callID,
          name: sanitize(rawName),
          status: "running",
          startedAt: created,
        }
        const input = sanitize(
          serializeArguments(sanitizeDeep(call?.arguments, sanitize)),
        )
        if (input.length > 0) part.input = input
        parts.push(part)
        toolParts.set(rawCallID, part)
      })
      const message: Message = {
        id,
        sessionID: outSessionID,
        role: "assistant",
        parts,
        created,
        status: "complete",
      }
      messages.push(message)
      lastAssistant = message
      continue
    }

    if (role === "tool") {
      if (!lastAssistant) continue
      // v0.9.2+ persists the result flag; absent/null on legacy rows.
      const ok = typeof record.ok === "boolean" ? record.ok : undefined
      const rawCallID =
        stringValue(record.tool_call_id) ?? stringValue(record.toolCallId)
      const existing =
        rawCallID && rawCallID.length > 0 ? toolParts.get(rawCallID) : undefined
      if (existing) {
        applyToolResult(existing, content, created, ok)
        const generatedOutput = readHansGeneratedOutput(record, sanitize)
        if (generatedOutput && existing.name === sanitize(stringValue(record.name) ?? "")) {
          existing.generatedOutput = generatedOutput
        } else {
          delete existing.generatedOutput
        }
        continue
      }
      const rawName = stringValue(record.name) ?? "tool"
      const rawPartID =
        rawCallID && rawCallID.length > 0 ? rawCallID : `tool_${rawId}_${orphanIndex++}`
      const partID = sanitize(rawPartID)
      const status = ok === undefined ? toolStatusFromContent(content) : ok ? "success" : "error"
      const part: ToolPart = {
        type: "tool",
        id: partID,
        callID: partID,
        name: rawName.length > 0 ? sanitize(rawName) : "tool",
        status,
        startedAt: created,
        endedAt: created,
      }
      if (status === "error") part.error = content
      else part.output = content
      const generatedOutput = readHansGeneratedOutput(record, sanitize)
      if (generatedOutput) part.generatedOutput = generatedOutput
      lastAssistant.parts.push(part)
      if (rawCallID && rawCallID.length > 0) toolParts.set(rawCallID, part)
      continue
    }

    if (role === "system") {
      messages.push({
        id,
        sessionID: outSessionID,
        role: "system",
        parts: [{ type: "text", id: sanitize(`${rawId}_text`), text: content }],
        created,
        status: "complete",
      })
      continue
    }

    if (role === "ui") {
      if (content.trim().length === 0) continue
      messages.push({
        id,
        sessionID: outSessionID,
        role: "assistant",
        parts: [
          { type: "text", id: sanitize(`${rawId}_text`), text: content },
        ],
        created,
        status: "complete",
      })
    }
  }
  return messages
}

/** Maps `GET /api/agents` rows and deliberately drops prompt/tools/canSpawn. */
export function normalizeAgents(
  raw: unknown,
  sanitize: Sanitize = identitySanitize,
): AgentInfo[] {
  if (!Array.isArray(raw)) return []
  const agents: AgentInfo[] = []
  // Same generous 1000-row entry cap as the session list.
  for (const entry of raw.slice(0, MAX_SESSION_LIST)) {
    const record = asRecord(entry)
    if (!record) continue
    const rawId = idText(record.id)
    if (!rawId) continue
    const id = sanitize(rawId)
    if (!id) continue
    const agent: AgentInfo = { id, name: id }
    if (typeof record.description === "string") {
      agent.description = sanitize(record.description)
    }
    agents.push(agent)
  }
  return agents
}

/** Synthesizes the single configured Hans model into the picker shape. */
export function hansModelInfo(model: string): ModelInfo {
  return {
    id: model,
    name: model,
    providerID: "hans",
    providerName: "Hans",
    variants: [],
    contextLimit: 0,
    capabilities: { tools: true, reasoning: true, image: false },
    status: "active",
    default: true,
  }
}
