import type {
  AppStatus,
  CreateMcpServerRequest,
  CreatedMcpServer,
  McpServerTestResult,
} from "@openchat/contracts"
import { APP_STATUSES } from "@openchat/contracts"
import { BackendError } from "./errors"
import { HansHttpError, type HansClient } from "./hans-client"
import { asRecord, idText } from "./hans-normalize"
import { requireAppName } from "./hans-mcp"
import { truncateChars, type Sanitize } from "./hans-sanitize"

/**
 * Hans MCP server administration (#62): create/test/reconnect/delete are
 * admin-only on the host (`403` before any name lookup), so a non-admin
 * service user answers `unsupported` citing the admin requirement — the same
 * mapping the connect/disconnect toggles use. The create path additionally
 * genericizes every failure: Hans error text could echo the just-submitted
 * credential (the client sanitizer only knows the Hans service secret), so
 * no upstream wording crosses on create. Test/reconnect errors keep only
 * the host's fixed probe code words; anything else becomes a fixed generic
 * string, because the adapter cannot know the stored server credential.
 */
async function adminCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof HansHttpError && error.status === 403) {
      throw new BackendError(
        "unsupported",
        "Hans MCP server administration requires an admin service user (hans#62)",
      )
    }
    throw error
  }
}

function cleanBounded(value: unknown, max: number, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value).trim()
  if (clean.length === 0) return undefined
  return truncateChars(clean, max)
}

function createdStatus(value: unknown): AppStatus {
  return typeof value === "string" &&
    (APP_STATUSES as readonly string[]).includes(value)
    ? (value as AppStatus)
    : "disabled"
}

/** Maps Hans' 201 create answer onto the contract row. */
export function normalizeCreatedMcpServer(
  raw: unknown,
  sanitize: Sanitize,
): CreatedMcpServer | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawName = idText(record.name)
  if (!rawName) return null
  const name = sanitize(rawName)
  if (!name) return null
  return {
    name,
    description: cleanBounded(record.description, 512, sanitize) ?? null,
    transport: cleanBounded(record.transport, 40, sanitize) ?? "url",
    status: createdStatus(record.status),
    managedBy: cleanBounded(record.managedBy, 40, sanitize) ?? "api",
  }
}

const MAX_TEST_TOOLS = 256
const MAX_TOOL_NAME = 256
/** Fixed generic probe-failure wording; never upstream free text. */
const TEST_FAILURE_ERROR = "Hans could not connect to the MCP server"
/** The only probe error words Hans emits (`classify_probe_error`). */
const TEST_ERROR_CODES = new Set(["authentication_failed", "timeout", "unavailable"])

function testErrorCode(value: unknown, sanitize: Sanitize): string | null {
  const clean = cleanBounded(value, 120, sanitize)
  if (!clean) return null
  return TEST_ERROR_CODES.has(clean) ? clean : TEST_FAILURE_ERROR
}

/**
 * Maps a Hans probe/reconnect answer. `status`/`error` are host code words,
 * kept bounded; `tools` keeps sanitized names only. `toolCount` counts what
 * the adapter actually returns, not the host's claim.
 */
export function normalizeMcpServerTestResult(
  raw: unknown,
  sanitize: Sanitize,
): McpServerTestResult | null {
  const record = asRecord(raw)
  if (!record) return null
  const rawName = idText(record.name)
  if (!rawName) return null
  const name = sanitize(rawName)
  if (!name) return null
  const tools: string[] = []
  if (Array.isArray(record.tools)) {
    for (const item of record.tools) {
      if (tools.length >= MAX_TEST_TOOLS) break
      const tool = cleanBounded(item, MAX_TOOL_NAME, sanitize)
      if (tool) tools.push(tool)
    }
  }
  const result: McpServerTestResult = {
    name,
    status: cleanBounded(record.status, 40, sanitize) ?? "unavailable",
    error: testErrorCode(record.error, sanitize),
    protocolVersion: cleanBounded(record.protocolVersion, 64, sanitize) ?? null,
    tools,
    toolCount: tools.length,
  }
  if (typeof record.disabled === "boolean") result.disabled = record.disabled
  return result
}

function requiredTestResult(
  raw: unknown,
  sanitize: Sanitize,
): McpServerTestResult {
  const result = normalizeMcpServerTestResult(raw, sanitize)
  if (!result) {
    throw new BackendError("unavailable", "Hans backend returned an invalid MCP test result")
  }
  return result
}

/**
 * Creates one server. Only the validated contract fields are sent (the
 * credential value goes to the host config write and is never logged or
 * echoed back through this adapter). Every HansHttpError on this path is
 * genericized to a fixed message by status — Hans' wording could quote the
 * submitted credential or URL userinfo, which the service-secret sanitizer
 * does not know. The host creates at most 10 servers a minute per user; its
 * 429 surfaces as the fixed `unavailable` wording below.
 */
export async function createHansMcpServer(
  client: HansClient,
  input: CreateMcpServerRequest,
): Promise<CreatedMcpServer> {
  const body: Record<string, unknown> = {
    name: input.name,
    transport: input.transport,
    url: input.url,
  }
  if (input.description !== undefined) body.description = input.description
  if (input.auth !== undefined) body.auth = input.auth
  let raw: unknown
  try {
    raw = await adminCall(() =>
      client.requestJson<unknown>("POST", "/api/mcp/servers", body),
    )
  } catch (error) {
    if (error instanceof BackendError && error.code === "unsupported") throw error
    if (error instanceof HansHttpError && error.status === 400) {
      throw new BackendError("invalid", "Hans rejected the MCP server configuration")
    }
    if (error instanceof HansHttpError && error.status === 409) {
      throw new BackendError(
        "conflict",
        "An MCP server with this name already exists",
      )
    }
    if (error instanceof HansHttpError) {
      throw new BackendError("unavailable", "Hans backend unavailable")
    }
    throw error
  }
  const created = normalizeCreatedMcpServer(raw, client.sanitize)
  if (!created) {
    throw new BackendError("unavailable", "Hans backend returned an invalid MCP server")
  }
  return created
}

export async function testHansMcpServer(
  client: HansClient,
  name: string,
): Promise<McpServerTestResult> {
  const server = requireAppName(name)
  const raw = await adminCall(() =>
    client.requestJson<unknown>(
      "POST",
      `/api/mcp/servers/${encodeURIComponent(server)}/test`,
    ),
  )
  return requiredTestResult(raw, client.sanitize)
}

export async function reconnectHansMcpServer(
  client: HansClient,
  name: string,
): Promise<McpServerTestResult> {
  const server = requireAppName(name)
  const raw = await adminCall(() =>
    client.requestJson<unknown>(
      "POST",
      `/api/mcp/servers/${encodeURIComponent(server)}/reconnect`,
    ),
  )
  return requiredTestResult(raw, client.sanitize)
}

export async function deleteHansMcpServer(
  client: HansClient,
  name: string,
): Promise<void> {
  const server = requireAppName(name)
  await adminCall(() =>
    client.requestJson<unknown>(
      "DELETE",
      `/api/mcp/servers/${encodeURIComponent(server)}`,
    ),
  )
}
