import { scopedStorage } from "../storage/scope"

/**
 * Browser-persisted marks of servers added from this browser — live mode only.
 *
 * Hans v0.9.2+ and the fake emit `managedBy: "api"` in their inventory
 * (hans#80), so those rows are authoritative without any client state. The
 * pinned live adapter's list has no owner field (and #67 removes that
 * adapter), so a live-created row would otherwise lose its Remove
 * affordance after a reload. The interim mark lives here: server **names
 * only** — never a URL or credential — under one namespaced key, with
 * bounded parsing (invalid, oversized or malformed entries fail closed to
 * no mark). A mark is only honoured for a row the live list actually
 * contains, and the stored set is pruned to present names on every list
 * load. The ownership predicate ignores marks entirely for Hans/fake rows.
 * On Hans and the fake, the backend additionally refuses operator-managed
 * deletion (409); the live adapter deletes by name without an owner check,
 * where the single-user model, the live-only mark and the confirmation
 * dialog are the mitigations. Once the live list supplies an authoritative
 * field, the host owns this decision and the mark can go.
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
    const raw = scopedStorage.getItem(STORAGE_KEY)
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
    scopedStorage.setItem(STORAGE_KEY, JSON.stringify([...marks]))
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
