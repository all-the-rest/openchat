import type {
  ActionPattern,
  AgentInstructions,
  CustomRule,
  CustomRuleMode,
  SessionHandoff,
  UpdateCustomRuleRequest,
} from "@openchat/contracts"
import { CUSTOM_RULE_MODES } from "@openchat/contracts"
import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import { asRecord, idText } from "./hans-normalize"
import { identitySanitize, sanitizeDeep, truncateChars, type Sanitize } from "./hans-sanitize"

/**
 * Hans owner policy (#64): per-agent instructions, custom-rule CRUD and
 * session handoffs. Instructions are owner text served back to the same
 * owner; they still pass the sanitizer (an echoed credential must not come
 * back as-is) and the host's 8000-character cap is enforced locally first
 * so an over-cap write never reaches the host. Unknown agents answer the
 * host's fixed 400, which the client maps to `invalid`.
 */
export const MAX_INSTRUCTIONS_CHARS = 8000
const MAX_RULE_ID = 200
const MAX_NOTE = 1000
/**
 * Generous cap on rules/handoffs list reads. The upstream body is already
 * size-capped (32 MiB), but a valid-but-absurd row count must not balloon
 * the normalized answer either; 1000 owner rows is far past any real list.
 */
const MAX_LIST_ENTRIES = 1000

function cleanBounded(value: unknown, max: number, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value)
  if (clean.length === 0) return undefined
  return truncateChars(clean, max)
}

function finiteNumber(value: unknown): number | undefined {
  return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function requireAgentID(agentID: string): string {
  const agent = agentID.trim()
  if (agent.length === 0) throw new BackendError("invalid", "An agent id is required")
  // Dot segments must never reach URL interpolation (see `requireAppName`).
  if (agent === "." || agent === "..") {
    throw new BackendError("invalid", "An agent id is required")
  }
  return agent
}

/**
 * Trims one path id and rejects empty/dot-segment values before interpolation.
 * Exported for `hans-phase3`'s pause/resume call, which interpolates a
 * session id the same way: `.`/`..`/`""` must never become a path segment
 * (they would collapse `/api/sessions/../pause` onto `/api/pause`).
 */
export function requirePathID(value: string, label: string): string {
  const id = value.trim()
  if (id.length === 0 || id === "." || id === "..") {
    throw new BackendError("invalid", label)
  }
  return id
}

function instructionsOf(
  raw: unknown,
  agentID: string,
  sanitize: Sanitize,
  sanitizeStream: Sanitize,
): AgentInstructions {
  const record = asRecord(raw)
  const text = typeof record?.instructions === "string" ? record.instructions : ""
  // Instruction text goes through the redaction-only stream sanitizer, not
  // the display sanitizer: secrets (incl. whitespace-variant echoes) are
  // still replaced, but newlines/tabs and other layout whitespace survive,
  // so multi-line instructions round-trip instead of reading back flattened
  // onto one line. CR line endings are normalized to LF first (instructions
  // only): the stream sanitizer strips `\r` as a control, which would read
  // CRLF back as " \n" and flatten CR-only text; normalizing before
  // sanitizing keeps secret matching unchanged (collapsed variants match
  // `\n` runs exactly as they matched `\r` runs). Reads are also capped at
  // the host limit: a stored value past 8000 code points (legacy row, host
  // bug) is truncated, never passed through — Hans counts code points, so
  // the cap must too.
  const clean = sanitizeStream(text.replace(/\r\n/g, "\n").replace(/\r/g, "\n"))
  const capped = truncateChars(clean, MAX_INSTRUCTIONS_CHARS)
  return { agent: sanitize(agentID), instructions: capped }
}

export async function getHansAgentInstructions(
  client: HansClient,
  agentID: string,
): Promise<AgentInstructions> {
  const agent = requireAgentID(agentID)
  const raw = await client.requestJson<unknown>(
    "GET",
    `/api/agents/${encodeURIComponent(agent)}/instructions`,
  )
  return instructionsOf(raw, agent, client.sanitize, client.sanitizeStream)
}

export async function putHansAgentInstructions(
  client: HansClient,
  agentID: string,
  text: string,
): Promise<AgentInstructions> {
  const agent = requireAgentID(agentID)
  if (Array.from(text).length > MAX_INSTRUCTIONS_CHARS) {
    throw new BackendError(
      "invalid",
      `Instructions must be at most ${MAX_INSTRUCTIONS_CHARS} characters`,
    )
  }
  const raw = await client.requestJson<unknown>(
    "PUT",
    `/api/agents/${encodeURIComponent(agent)}/instructions`,
    { instructions: text },
  )
  return instructionsOf(raw, agent, client.sanitize, client.sanitizeStream)
}

function ruleMode(value: unknown): CustomRuleMode {
  return typeof value === "string" &&
    (CUSTOM_RULE_MODES as readonly string[]).includes(value)
    ? (value as CustomRuleMode)
    : "ask"
}

function normalizePattern(raw: unknown, sanitize: Sanitize): ActionPattern {
  const record = asRecord(raw) ?? {}
  const pattern: ActionPattern = {}
  const tool = cleanBounded(record.tool, 128, sanitize)
  if (tool) pattern.tool = tool
  const server = cleanBounded(record.server, 128, sanitize)
  if (server) pattern.server = server
  const resource = cleanBounded(record.resource, 512, sanitize)
  if (resource) pattern.resource = resource
  return pattern
}

/** Maps one Hans rule row; rows without a usable id are skipped. */
export function normalizeCustomRule(
  raw: unknown,
  sanitize: Sanitize = identitySanitize,
): CustomRule | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawID = idText(record.id)
  if (!rawID) return null
  const id = sanitize(rawID)
  if (!id || id.length > MAX_RULE_ID) return null
  const rule: CustomRule = {
    id,
    actionPattern: normalizePattern(record.actionPattern, sanitize),
    mode: ruleMode(record.mode),
    createdAt: finiteNumber(record.createdAt) ?? finiteNumber(record.created_at) ?? 0,
    updatedAt: finiteNumber(record.updatedAt) ?? finiteNumber(record.updated_at) ?? 0,
  }
  // An explicitly stored empty note (`note: ""`) is kept as `""`: Hans
  // distinguishes it from an absent note (`Some("")` vs `None` on write,
  // serialized verbatim), so dropping it here would lose that state.
  if (typeof record.note === "string") {
    const note = sanitize(record.note)
    rule.note = truncateChars(note, MAX_NOTE)
  }
  return rule
}

function requiredRule(raw: unknown, sanitize: Sanitize): CustomRule {
  const rule = normalizeCustomRule(raw, sanitize)
  if (!rule) {
    throw new BackendError("unavailable", "Hans backend returned an invalid custom rule")
  }
  return rule
}

function patternBody(pattern: ActionPattern): Record<string, unknown> {
  const body: Record<string, unknown> = {}
  if (pattern.tool !== undefined) body.tool = pattern.tool
  if (pattern.server !== undefined) body.server = pattern.server
  if (pattern.resource !== undefined) body.resource = pattern.resource
  return body
}

export async function listHansRules(client: HansClient): Promise<CustomRule[]> {
  const raw = await client.requestJson<unknown>("GET", "/api/rules")
  const data = asRecord(raw)?.data
  if (!Array.isArray(data)) return []
  const rules: CustomRule[] = []
  for (const item of data.slice(0, MAX_LIST_ENTRIES)) {
    const rule = normalizeCustomRule(item, client.sanitize)
    if (rule) rules.push(rule)
  }
  return rules
}

export async function createHansRule(
  client: HansClient,
  input: { actionPattern: ActionPattern; mode: CustomRuleMode; note?: string },
): Promise<CustomRule> {
  const body: Record<string, unknown> = {
    actionPattern: patternBody(input.actionPattern),
    mode: input.mode,
  }
  if (input.note !== undefined) body.note = input.note
  const raw = await client.requestJson<unknown>("POST", "/api/rules", body)
  return requiredRule(raw, client.sanitize)
}

export async function updateHansRule(
  client: HansClient,
  id: string,
  patch: UpdateCustomRuleRequest,
): Promise<CustomRule> {
  const ruleID = requirePathID(id, "A rule id is required")
  const body: Record<string, unknown> = {}
  if (patch.actionPattern !== undefined) body.actionPattern = patternBody(patch.actionPattern)
  if (patch.mode !== undefined) body.mode = patch.mode
  // `note: null` clears the stored note; absent keeps it (host semantics).
  if (patch.note !== undefined) body.note = patch.note
  if (Object.keys(body).length === 0) {
    throw new BackendError("invalid", "Provide at least one of actionPattern, mode or note")
  }
  const raw = await client.requestJson<unknown>(
    "PATCH",
    `/api/rules/${encodeURIComponent(ruleID)}`,
    body,
  )
  return requiredRule(raw, client.sanitize)
}

export async function deleteHansRule(client: HansClient, id: string): Promise<void> {
  const ruleID = requirePathID(id, "A rule id is required")
  await client.requestJson<unknown>(
    "DELETE",
    `/api/rules/${encodeURIComponent(ruleID)}`,
  )
}

/** Maps one Hans handoff row; rows without a usable id are skipped. */
export function normalizeSessionHandoff(
  raw: unknown,
  fallbackSessionID: string,
  sanitize: Sanitize = identitySanitize,
): SessionHandoff | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawID = idText(record.id)
  if (!rawID) return null
  const id = sanitize(rawID)
  if (!id || id.length > MAX_RULE_ID) return null
  const rawSession = idText(record.sessionId) ?? idText(record.session_id) ?? fallbackSessionID
  return {
    id,
    sessionID: cleanBounded(rawSession, MAX_RULE_ID, sanitize) ?? sanitize(fallbackSessionID),
    ruleID: cleanBounded(record.ruleId, MAX_RULE_ID, sanitize) ?? "",
    tool: cleanBounded(record.tool, 256, sanitize) ?? "",
    status: cleanBounded(record.status, 40, sanitize) ?? "pending",
    detail: sanitizeDeep(record.detail ?? null, sanitize),
    createdAt: finiteNumber(record.createdAt) ?? finiteNumber(record.created_at) ?? 0,
    handledAt: finiteNumber(record.handledAt) ?? finiteNumber(record.handled_at) ?? null,
  }
}

export async function listHansSessionHandoffs(
  client: HansClient,
  sessionID: string,
): Promise<SessionHandoff[]> {
  const session = requirePathID(sessionID, "A session id is required")
  const raw = await client.requestJson<unknown>(
    "GET",
    `/api/sessions/${encodeURIComponent(session)}/handoffs`,
  )
  const data = asRecord(raw)?.data
  if (!Array.isArray(data)) return []
  const handoffs: SessionHandoff[] = []
  for (const item of data.slice(0, MAX_LIST_ENTRIES)) {
    const handoff = normalizeSessionHandoff(item, sessionID, client.sanitize)
    if (handoff) handoffs.push(handoff)
  }
  return handoffs
}

export async function markHansHandoffHandled(
  client: HansClient,
  sessionID: string,
  handoffID: string,
): Promise<void> {
  const session = requirePathID(sessionID, "A session id is required")
  const id = requirePathID(handoffID, "A handoff id is required")
  await client.requestJson<unknown>(
    "PATCH",
    `/api/sessions/${encodeURIComponent(session)}/handoffs/${encodeURIComponent(id)}`,
    { status: "handled" },
  )
}
