import type { AppServer, AppSkill, AppStatus } from "@openchat/contracts"
import { BackendError } from "./errors"
import { mapHans403, type HansClient } from "./hans-client"
import { asRecord, idText } from "./hans-records"
import type { Sanitize } from "./hans-sanitize"
import type { AppsSnapshot } from "./index"

/**
 * Hans MCP statuses: `ready` (connected), `starting`/`backing-off` (pending),
 * `failed`, `disabled` and `permission` (caller lacks the server permission and
 * receives no tools/agents). The contract has no permission state; those
 * entries are kept as `disabled` so they stay visible without offering a
 * connect action the service user cannot perform.
 */
function appStatus(rawStatus: unknown, disabled: boolean): AppStatus | undefined {
  if (disabled) return "disabled"
  switch (rawStatus) {
    case "ready":
    case "connected":
      return "connected"
    case "starting":
    case "backing-off":
    case "pending":
      return "pending"
    case "failed":
      return "failed"
    case "disabled":
      return "disabled"
    case "permission":
      return "disabled"
    case "needs_auth":
      return "needs_auth"
    default:
      return undefined
  }
}

const MAX_ERROR = 300

function cleanText(value: unknown, max: number, sanitize: Sanitize): string | undefined {
  if (typeof value !== "string") return undefined
  const clean = sanitize(value).replace(/\s+/g, " ").trim()
  if (clean.length === 0) return undefined
  return clean.length > max ? `${clean.slice(0, max)}…` : clean
}

/** Hans configures no list cap for servers/skills; 1000 is a generous bound. */
const MAX_APP_ROWS = 1000

/** Maps `GET /api/mcp/servers` onto the apps contract. */
export function normalizeApps(raw: unknown, sanitize: Sanitize): AppsSnapshot {
  const body = asRecord(raw)
  const rows = body?.data
  const servers: AppServer[] = []
  if (Array.isArray(rows)) {
    for (const item of rows.slice(0, MAX_APP_ROWS)) {
      const record = asRecord(item)
      if (!record) continue
      const rawName = typeof record.name === "string" ? sanitize(record.name).trim() : ""
      if (rawName.length === 0) continue
      const status = appStatus(record.status, record.disabled === true)
      if (!status) continue
      const server: AppServer = { name: rawName, status }
      const title = cleanText(record.title, 120, sanitize)
      if (title !== undefined) server.title = title
      // Owner marking (`api` for a server created through the admin surface)
      // when the host record carries it; absent stays host-owned in the UI.
      const managedBy = cleanText(record.managedBy, 40, sanitize)
      if (managedBy !== undefined) server.managedBy = managedBy
      // `tools` and `agents` have no contract fields and stay upstream; the
      // permission entries expose none of either and are still kept above.
      if (status === "failed" || status === "needs_auth") {
        const error = cleanText(record.error, MAX_ERROR, sanitize)
        if (error !== undefined) server.error = error
      }
      servers.push(server)
    }
  }
  const skills: AppSkill[] = []
  const rawSkills = body?.skills
  if (Array.isArray(rawSkills)) {
    for (const item of rawSkills.slice(0, MAX_APP_ROWS)) {
      const record = asRecord(item)
      if (!record) continue
      const rawId = idText(record.id)
      if (!rawId) continue
      const id = sanitize(rawId)
      if (!id) continue
      const name = cleanText(record.name, 120, sanitize) ?? id
      const skill: AppSkill = { id, name }
      const description = cleanText(record.description, 300, sanitize)
      if (description !== undefined) skill.description = description
      if (typeof record.autoinvoke === "boolean") skill.autoinvoke = record.autoinvoke
      skills.push(skill)
    }
  }
  return { servers, skills }
}

export function requireAppName(name: string): string {
  const server = name.trim()
  if (server.length === 0) throw new BackendError("invalid", "An app name is required")
  // Dot segments must never reach URL interpolation: a bare "." or ".."
  // path segment could be normalised by intermediaries into a parent path.
  if (server === "." || server === "..") {
    throw new BackendError("invalid", "An app name is required")
  }
  return server
}

export async function toggleHansApp(
  client: HansClient,
  action: "connect" | "disconnect",
  name: string,
): Promise<void> {
  const server = requireAppName(name)
  try {
    await client.requestJson<unknown>(
      "POST",
      `/api/mcp/servers/${encodeURIComponent(server)}/${action}`,
    )
  } catch (error) {
    const mapped = mapHans403(
      error,
      "unsupported",
      "Hans MCP toggles require an admin service user (hans#58)",
    )
    if (mapped) throw mapped
    throw error
  }
}
