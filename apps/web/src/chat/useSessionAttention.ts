import { useCallback, useEffect, useRef, useState } from "react"
import { useEventStreamOrNull } from "../api/events"
import { api } from "../api/client"

export interface AttentionEntry {
  generation: string
  revision: number
  unread: boolean
}

/** The host is authoritative. An incomplete list cannot support attention edits. */
export function parseAttention(value: unknown): Map<string, AttentionEntry> {
  const rows = (value as { sessions?: unknown } | null)?.sessions
  if (!Array.isArray(rows)) throw new Error("Invalid attention response")
  const result = new Map<string, AttentionEntry>()
  for (const row of rows) {
    if (!row || typeof row.sessionID !== "string" || !row.sessionID || result.has(row.sessionID) ||
      typeof row.generation !== "string" || !row.generation || row.generation.length > 64 ||
      !Number.isSafeInteger(row.revision) || row.revision < 0 || typeof row.unread !== "boolean") {
      throw new Error("Invalid attention row")
    }
    result.set(row.sessionID, { generation: row.generation, revision: row.revision, unread: row.unread })
  }
  return result
}

export function useSessionAttention(sessions: readonly { id: string }[]) {
  const stream = useEventStreamOrNull()
  const [rows, setRows] = useState<Map<string, AttentionEntry> | null>(null)
  const [pending, setPending] = useState(false)
  const alive = useRef(false)
  const epoch = useRef(0)
  const busy = useRef(false)
  const sessionKey = sessions.map(session => session.id).sort().join("\u0000")
  useEffect(() => {
    alive.current = true
    return () => { alive.current = false; epoch.current++ }
  }, [])

  const refresh = useCallback(async () => {
    const ticket = ++epoch.current
    let next: Map<string, AttentionEntry> | null = null
    try { next = parseAttention(await api.sessionAttention()) } catch { /* Older host or unavailable metadata. */ }
    if (alive.current && epoch.current === ticket) setRows(next)
  }, [])

  useEffect(() => { void refresh() }, [refresh, sessionKey, stream?.reconnect])
  const subscribe = stream?.subscribe
  useEffect(() => subscribe?.(event => {
    if (String(event.type) === "session.attention.changed") void refresh()
  }), [refresh, subscribe])

  const toggle = async (id: string, observed: AttentionEntry): Promise<boolean> => {
    if (busy.current || rows?.get(id) !== observed) return false
    busy.current = true
    setPending(true)
    ++epoch.current // pre-edit reads must not replace the observed revision
    let ok = false
    try {
      await api.setSessionAttention(id, { action: observed.unread ? "read" : "unread", generation: observed.generation, revision: observed.revision })
      ok = true
    } catch { /* A conflict still requires an authoritative reload. */ }
    if (alive.current) await refresh()
    busy.current = false
    if (alive.current) setPending(false)
    return ok
  }

  return { rows, pending, toggle }
}
