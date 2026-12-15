/**
 * Browser-persisted marks of servers added from this browser profile.
 *
 * Hans' inventory does not emit `managedBy` (create answers do) — hans#80
 * tracks emitting it in inventory entries — so after a reload a UI-created
 * Hans row would otherwise look host-configured and lose its Remove
 * affordance. The interim marking lives here: server **names only** — never
 * a URL or credential — under one namespaced key, with bounded parsing
 * (invalid, oversized or malformed entries fail closed to no mark). A mark
 * is only ever honoured for a row the live list actually contains, and the
 * stored set is pruned to present names on every list load. On Hans and the
 * fake, the backend additionally refuses operator-managed deletion (409),
 * so a name later reused by operator config fails safe there; the live
 * adapter deletes by name without an owner check, where the single-user
 * model and the confirmation dialog are the mitigations. The durable fix
 * is hans#80; the backend-reported mark wins whenever it is present.
 */
const STORAGE_KEY = "openchat.mcp.userServers.v1"
const MAX_MARKS = 256
const MAX_NAME_LENGTH = 128

function isBoundedName(entry: unknown): entry is string {
  return typeof entry === "string" && entry.length > 0 && entry.length <= MAX_NAME_LENGTH
}

/** Names marked in this browser profile; empty when storage is unavailable. */
export function loadUserServerMarks(): ReadonlySet<string> {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY)
    if (raw === null) return new Set()
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return new Set()
    return new Set(parsed.filter(isBoundedName).slice(0, MAX_MARKS))
  } catch {
    return new Set()
  }
}

/** Persists the mark set (names only). A full/blocked store drops the marks. */
export function saveUserServerMarks(marks: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...marks]))
  } catch {
    // Storage unavailable (private mode, quota): marks simply do not persist.
  }
}

export function withMark(marks: ReadonlySet<string>, name: string): ReadonlySet<string> {
  if (marks.has(name)) return marks
  const next = new Set(marks)
  next.add(name)
  return next
}

export function withoutMark(marks: ReadonlySet<string>, name: string): ReadonlySet<string> {
  if (!marks.has(name)) return marks
  const next = new Set(marks)
  next.delete(name)
  return next
}

/**
 * Drops marks whose server is no longer in the live list. Returns the
 * original set (same reference) when nothing changed, so callers can skip
 * the write-back.
 */
export function pruneMarks(
  marks: ReadonlySet<string>,
  presentNames: ReadonlySet<string>,
): ReadonlySet<string> {
  let pruned: Set<string> | null = null
  for (const name of marks) {
    if (!presentNames.has(name)) {
      pruned ??= new Set(marks)
      pruned.delete(name)
    }
  }
  return pruned ?? marks
}
