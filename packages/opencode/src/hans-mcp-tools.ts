import type {
  ApproveMcpToolsRequest,
  McpServerEvent,
  McpServerEvents,
  McpServerTools,
  McpToolMode,
  McpToolPolicy,
  McpToolRunResult,
  RunMcpToolRequest,
  SetMcpToolPolicyRequest,
} from "@openchat/contracts"
import { MCP_TOOL_MODES } from "@openchat/contracts"
import { BackendError } from "./errors"
import { HansHttpError, mapHans403, type HansClient } from "./hans-client"
import { requireAppName } from "./hans-mcp"
import { asRecord, idText } from "./hans-records"
import { identitySanitize, sanitizeDeep, truncateChars, type Sanitize } from "./hans-sanitize"

/**
 * Hans per-tool MCP controls (#63): server detail with the approved-snapshot
 * policy state, refresh, bulk approve, per-tool enable/mode patch and the
 * permission-gated single-tool run. Mutations and runs are admin-only on the
 * host (403 before lookup) and map to `unsupported` like the admin surface;
 * detail is visibility-based and keeps its uniform `not_found`. Responses
 * are picked field-by-field here, so no url/command/credential upstream
 * field can cross into the contract by accident.
 */
async function adminCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    const mapped = mapHans403(
      error,
      "unsupported",
      "Hans MCP tool administration requires an admin service user (hans#63)",
    )
    if (mapped) throw mapped
    throw error
  }
}

const MAX_TOOL_NAME = 256
/** Parity with the test-result cap: detail lists never exceed 256 tools. */
const MAX_TOOLS = 256
const MAX_SERVER_NAME = 200
const MAX_DESCRIPTION = 2048
const MAX_SCHEMA_CHARS = 16 * 1024
const APPROVAL_REQUIRED = "MCP tool run requires approval (mode: ask)"

function cleanBounded(value: unknown, max: number, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value)
  if (clean.length === 0) return undefined
  return truncateChars(clean, max)
}

function toolMode(value: unknown): McpToolMode {
  return typeof value === "string" &&
    (MCP_TOOL_MODES as readonly string[]).includes(value)
    ? (value as McpToolMode)
    : "ask"
}

/**
 * Bounds a tool schema the way the host bounds its own: deep-sanitized, and
 * replaced by an empty-object marker past 16 KiB serialized so one detail
 * page cannot balloon on a legacy oversized row.
 */
function boundedSchema(value: unknown, sanitize: Sanitize): unknown {
  // Size is judged on the raw schema first (as Hans does): a schema past
  // 16 KiB serialized becomes the truncated marker rather than a
  // deep-sanitized copy whose long strings were already cut to 4096.
  let serialized: string
  try {
    serialized = JSON.stringify(value) ?? ""
  } catch {
    return { type: "object", properties: {}, _truncated: true }
  }
  if (serialized.length > MAX_SCHEMA_CHARS) {
    return { type: "object", properties: {}, _truncated: true }
  }
  return sanitizeDeep(value, sanitize)
}

/** Maps one Hans tool row; rows without a usable name are skipped. */
export function normalizeMcpTool(
  raw: unknown,
  fallbackServer: string,
  sanitize: Sanitize = identitySanitize,
): McpToolPolicy | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawName = idText(record.name)
  if (!rawName) return null
  const name = sanitize(rawName)
  if (!name || name.length > MAX_TOOL_NAME) return null
  const pending = record.pending === true
  const tool: McpToolPolicy = {
    server: cleanBounded(record.server, MAX_SERVER_NAME, sanitize) ?? sanitize(fallbackServer),
    name,
    description: cleanBounded(record.description, MAX_DESCRIPTION, sanitize) ?? "",
    classification:
      cleanBounded(record.classification, 40, sanitize) ?? "unknown",
    enabled: record.enabled === true,
    mode: toolMode(record.mode),
    pending,
    approved: record.approved === true,
    status: cleanBounded(record.status, 40, sanitize) ?? (pending ? "pending-review" : "approved"),
  }
  const fingerprint = cleanBounded(record.fingerprint, 128, sanitize)
  if (fingerprint) tool.fingerprint = fingerprint
  if ("approvedDescription" in record) {
    tool.approvedDescription =
      cleanBounded(record.approvedDescription, MAX_DESCRIPTION, sanitize) ?? null
  }
  if ("approvedClassification" in record) {
    tool.approvedClassification =
      cleanBounded(record.approvedClassification, 40, sanitize) ?? null
  }
  if ("inputSchema" in record) tool.inputSchema = boundedSchema(record.inputSchema, sanitize)
  return tool
}

/** Maps the Hans server-detail body (also the refresh/approve answer). */
export function normalizeMcpServerTools(
  raw: unknown,
  fallbackName: string,
  sanitize: Sanitize = identitySanitize,
): McpServerTools | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawName = idText(record.name) ?? idText(record.server) ?? fallbackName
  const name = cleanBounded(rawName, MAX_SERVER_NAME, sanitize) ?? sanitize(fallbackName)
  if (!name) return null
  const tools: McpToolPolicy[] = []
  if (Array.isArray(record.tools)) {
    for (const item of record.tools) {
      if (tools.length >= MAX_TOOLS) break
      const tool = normalizeMcpTool(item, name, sanitize)
      if (tool) tools.push(tool)
    }
  }
  return {
    name,
    status: cleanBounded(record.status, 40, sanitize) ?? "unknown",
    protocolVersion: cleanBounded(record.protocolVersion, 64, sanitize) ?? null,
    eventsCapable: record.eventsCapable === true,
    disabled: record.disabled === true,
    description: cleanBounded(record.description, 512, sanitize) ?? null,
    tools,
  }
}

function requiredDetail(
  raw: unknown,
  name: string,
  sanitize: Sanitize,
): McpServerTools {
  const detail = normalizeMcpServerTools(raw, name, sanitize)
  if (!detail) {
    throw new BackendError("unavailable", "Hans backend returned an invalid MCP tool detail")
  }
  return detail
}

export async function listHansMcpTools(
  client: HansClient,
  name: string,
): Promise<McpServerTools> {
  const server = requireAppName(name)
  const raw = await client.requestJson<unknown>(
    "GET",
    `/api/mcp/servers/${encodeURIComponent(server)}`,
  )
  return requiredDetail(raw, server, client.sanitize)
}

const MAX_EVENTS = 256
const MAX_EVENT_NAME = 256

/** Maps one Hans event-discovery row; rows without a usable name are skipped. */
export function normalizeMcpServerEvent(
  raw: unknown,
  sanitize: Sanitize = identitySanitize,
): McpServerEvent | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawName = idText(record.name)
  if (!rawName) return null
  const name = sanitize(rawName)
  if (!name || name.length > MAX_EVENT_NAME) return null
  const delivery: string[] = []
  if (Array.isArray(record.delivery)) {
    for (const item of record.delivery) {
      if (delivery.length >= 16) break
      const clean = cleanBounded(item, 40, sanitize)
      if (clean) delivery.push(clean)
    }
  }
  // `requiresArgs` from the schema's `required` list only: Hans validates
  // trigger args against inputSchema at creation, and the schema itself
  // (which may embed descriptions/values) never crosses into the contract.
  const schema = asRecord(record.inputSchema)
  const required = schema?.required
  const requiresArgs = Array.isArray(required) && required.length > 0
  return {
    name,
    description: cleanBounded(record.description, MAX_DESCRIPTION, sanitize) ?? null,
    delivery,
    requiresArgs,
  }
}

/** Maps the Hans events-discovery body; schemas never cross into the contract. */
export function normalizeMcpServerEvents(
  raw: unknown,
  fallbackName: string,
  sanitize: Sanitize = identitySanitize,
): McpServerEvents | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawName = idText(record.name) ?? idText(record.server) ?? fallbackName
  const name = cleanBounded(rawName, MAX_SERVER_NAME, sanitize) ?? sanitize(fallbackName)
  if (!name) return null
  const events: McpServerEvent[] = []
  if (Array.isArray(record.events)) {
    for (const item of record.events) {
      if (events.length >= MAX_EVENTS) break
      const event = normalizeMcpServerEvent(item, sanitize)
      if (event) events.push(event)
    }
  }
  return {
    name,
    status: cleanBounded(record.status, 40, sanitize) ?? "unknown",
    eventsCapable: record.eventsCapable === true,
    events,
  }
}

/**
 * Hans event discovery (`GET /api/mcp/servers/:name/events`): fail-closed
 * host-side (403 while automations are disabled maps to `unsupported` like
 * the other automation routes; unknown/foreign servers keep Hans' 404).
 */
export async function listHansMcpServerEvents(
  client: HansClient,
  name: string,
): Promise<McpServerEvents> {
  const server = requireAppName(name)
  const raw = await client.requestJson<unknown>(
    "GET",
    `/api/mcp/servers/${encodeURIComponent(server)}/events`,
  ).catch((error: unknown) => {
    // The disabled-automations 403 is the only body Hans documents here;
    // keep its fixed wording out of the contract like the schedule routes.
    if (error instanceof HansHttpError && error.status === 403) {
      throw new BackendError("unsupported", "Hans automations are disabled")
    }
    throw error
  })
  const events = normalizeMcpServerEvents(raw, server, client.sanitize)
  if (!events) {
    throw new BackendError("unavailable", "Hans backend returned an invalid MCP event discovery")
  }
  return events
}

export async function refreshHansMcpTools(
  client: HansClient,
  name: string,
): Promise<McpServerTools> {
  const server = requireAppName(name)
  const raw = await adminCall(() =>
    client.requestJson<unknown>(
      "POST",
      `/api/mcp/servers/${encodeURIComponent(server)}/refresh`,
    ),
  )
  return requiredDetail(raw, server, client.sanitize)
}

export async function approveHansMcpTools(
  client: HansClient,
  name: string,
  input: ApproveMcpToolsRequest,
): Promise<McpServerTools> {
  const server = requireAppName(name)
  const body: Record<string, unknown> =
    input.all === true ? { all: true } : { tools: [...(input.tools ?? [])] }
  const raw = await adminCall(() =>
    client.requestJson<unknown>(
      "POST",
      `/api/mcp/servers/${encodeURIComponent(server)}/approve`,
      body,
    ),
  )
  return requiredDetail(raw, server, client.sanitize)
}

export async function setHansMcpToolPolicy(
  client: HansClient,
  name: string,
  tool: string,
  patch: SetMcpToolPolicyRequest,
): Promise<McpToolPolicy> {
  const server = requireAppName(name)
  const toolName = requireAppName(tool)
  const body: Record<string, unknown> = {}
  if (patch.enabled !== undefined) body.enabled = patch.enabled
  if (patch.mode !== undefined) body.mode = patch.mode
  if (Object.keys(body).length === 0) {
    throw new BackendError("invalid", "Provide at least one of enabled or mode")
  }
  const raw = await adminCall(() =>
    client.requestJson<unknown>(
      "PATCH",
      `/api/mcp/servers/${encodeURIComponent(server)}/tools/${encodeURIComponent(toolName)}`,
      body,
    ),
  )
  const policy = normalizeMcpTool(raw, server, client.sanitize)
  if (!policy) {
    throw new BackendError("unavailable", "Hans backend returned an invalid MCP tool policy")
  }
  return policy
}

/**
 * Runs one tool. The host's fixed 409 bodies stay `conflict`; the
 * approval-required variant gets the adapter's own fixed wording so the UI
 * can key on the code/message pair without trusting upstream text.
 */
export async function runHansMcpTool(
  client: HansClient,
  name: string,
  tool: string,
  input: RunMcpToolRequest,
): Promise<McpToolRunResult> {
  const server = requireAppName(name)
  const toolName = requireAppName(tool)
  const body: Record<string, unknown> = { arguments: input.arguments }
  if (input.approved !== undefined) body.approved = input.approved
  let raw: unknown
  try {
    raw = await adminCall(() =>
      client.requestJson<unknown>(
        "POST",
        `/api/mcp/servers/${encodeURIComponent(server)}/tools/${encodeURIComponent(toolName)}/run`,
        body,
      ),
    )
  } catch (error) {
    if (
      error instanceof HansHttpError &&
      error.status === 409 &&
      error.message.toLowerCase().includes("approval required")
    ) {
      throw new BackendError("conflict", APPROVAL_REQUIRED)
    }
    throw error
  }
  const record = asRecord(raw)
  if (!record || record.ok !== true) {
    throw new BackendError("unavailable", "Hans backend returned an invalid MCP tool run result")
  }
  return {
    server: cleanBounded(record.server, MAX_SERVER_NAME, client.sanitize) ?? client.sanitize(server),
    tool: cleanBounded(record.tool, MAX_TOOL_NAME, client.sanitize) ?? client.sanitize(toolName),
    ok: true,
    result: sanitizeDeep(record.result, client.sanitize),
  }
}
