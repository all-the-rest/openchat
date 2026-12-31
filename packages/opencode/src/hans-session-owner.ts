import { BackendError } from "./errors"
import type { HansClient } from "./hans-client"
import { MAX_SESSION_LIST } from "./hans-normalize"
import { asRecord, idText } from "./hans-records"
import { truncateChars } from "./hans-sanitize"

const MAX_SESSION_AGENTS = 512 // evict least-recently tracked beyond the cap
const MAX_TRACKED_AGENT = 200 // sanitized+bounded cap for retained agent strings


export async function listHansOwnedSessionIDs(client: HansClient, owner: string | undefined, requireComplete = false): Promise<string[]> {
  if (!owner) {
    if (requireComplete) throw new BackendError("unavailable", "Invalid Hans owner identity")
    return []
  }
  const body = await client.requestJson<unknown>("GET", "/api/sessions")
  const data = asRecord(body)?.data
  if (!Array.isArray(data)) throw new BackendError("unavailable", "Invalid Hans session list")
  if (requireComplete) {
    // The bounded inventory is fine for attention, but a full destructive
    // operation must not infer that a capped or invalid inventory is complete.
    if (data.length >= MAX_SESSION_LIST) throw new BackendError("unavailable", "Incomplete Hans session list")
    const seen = new Set<string>()
    for (const raw of data) {
      const row = asRecord(raw)
      if (!row || typeof row.id !== "string" || row.id.length === 0 || client.sanitize(row.id) !== row.id
        || typeof row.username !== "string" || row.username.length === 0 || seen.has(row.id)) {
        throw new BackendError("unavailable", "Invalid Hans session list")
      }
      seen.add(row.id)
    }
  }
  return data.slice(0, MAX_SESSION_LIST).flatMap((raw) => {
    const row = asRecord(raw)
    return row?.username === owner && typeof row.id === "string" && client.sanitize(row.id) === row.id
      ? [row.id] : []
  })
}

export function trackHansSession(agents: Map<string, string>, sanitize: (value: string) => string, raw: unknown, fallbackID?: string, fallbackAgent?: string): void {
  const record = asRecord(raw)
  const id = idText(record?.id) ?? fallbackID
  const rawAgent = typeof record?.agent === "string" ? record.agent : undefined
  const cleanAgent = sanitize(rawAgent ?? fallbackAgent ?? "")
  const agent = truncateChars(cleanAgent, MAX_TRACKED_AGENT)
  if (id && agent.length > 0) {
    agents.delete(id) // re-tracking refreshes LRU position
    agents.set(id, agent)
  }
  while (agents.size > MAX_SESSION_AGENTS) {
    const oldest = agents.keys().next().value
    if (oldest !== undefined) agents.delete(oldest)
  }
}
