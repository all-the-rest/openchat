import {
  MEMORY_ARCHIVE_SEARCH_DEFAULT_LIMIT, MEMORY_ARCHIVE_SEARCH_MAX_LIMIT,
  MEMORY_ARCHIVE_SEARCH_MAX_OFFSET,
} from "@openchat/contracts"
import type {
  MemoryArchiveQuery, MemoryArchiveResult, MemoryAuditEntry, MemoryFact,
} from "@openchat/contracts"
import { FACTS_FULL_SCAN_MAX_BYTES } from "./memory-files"
import type { MemoryFiles } from "./memory-files"
import { isExpired } from "./memory-model"

/**
 * Full-store archive search (#102). The ordinary store read keeps the newest
 * 20,000-row window; this path scans the whole `facts.jsonl` (bounded by
 * `FACTS_FULL_SCAN_MAX_BYTES`), keeps the last row per id, applies effective
 * status (derived expiry included), and returns a deterministic newest-first
 * page. No row is modified and no index is written.
 */
const reportedArchiveCorruption = new Set<string>()
const reportedArchiveScanCap = new Set<string>()

export interface ArchiveSearchSource {
  files: MemoryFiles
  dir: string
  logAudit: (
    actor: string, action: MemoryAuditEntry["action"], reason: string, ids: string[],
  ) => void
}

export function searchArchive(
  source: ArchiveSearchSource, query: MemoryArchiveQuery, at: number,
): MemoryArchiveResult {
  const { facts, corrupt, truncated } = source.files.readAllFacts()
  if (corrupt > 0 && !reportedArchiveCorruption.has(source.dir)) {
    reportedArchiveCorruption.add(source.dir)
    source.logAudit("system", "corrupt", `skipped ${corrupt} malformed line(s)`, [])
  }
  if (truncated && !reportedArchiveScanCap.has(source.dir)) {
    reportedArchiveScanCap.add(source.dir)
    source.logAudit(
      "system", "corrupt",
      `archive scan cap reached; ignored rows older than the newest ${FACTS_FULL_SCAN_MAX_BYTES} bytes`, [],
    )
  }
  const byId = new Map<string, MemoryFact>()
  for (const fact of facts) byId.set(fact.id, fact)
  const search = (query.search ?? "").trim().toLowerCase()
  const topicTag = (query.topicTag ?? "").trim().toLowerCase()
  const matched = [...byId.values()].filter((fact) => {
    if (query.kind && fact.kind !== query.kind) return false
    if (query.trust && fact.trust !== query.trust) return false
    const status = isExpired(fact, at) ? "expired" : fact.status
    if (query.status && status !== query.status) return false
    // A legacy row has no scope, so it is unknown: it appears only in the
    // unfiltered view, never under `shared` or `own` (#101).
    if (query.scope && fact.scope !== query.scope) return false
    if (topicTag) {
      const topicHit = fact.topic.toLowerCase().includes(topicTag)
      const tagHit = fact.tags.some((tag) => tag.toLowerCase().includes(topicTag))
      if (!topicHit && !tagHit) return false
    }
    if (search) {
      const haystack = [
        fact.id, fact.kind, fact.topic, fact.text,
        fact.source?.sessionID, fact.source?.messageID, ...fact.tags,
      ].join("\n").toLowerCase()
      if (!haystack.includes(search)) return false
    }
    return true
  }).sort((a, b) => (
    a.createdAt === b.createdAt
      ? a.id.localeCompare(b.id)
      : a.createdAt < b.createdAt ? 1 : -1
  ))
  const limit = Math.max(1, Math.min(
    Math.floor(query.limit ?? MEMORY_ARCHIVE_SEARCH_DEFAULT_LIMIT),
    MEMORY_ARCHIVE_SEARCH_MAX_LIMIT,
  ))
  const offset = Math.max(0, Math.min(
    Math.floor(query.offset ?? 0), MEMORY_ARCHIVE_SEARCH_MAX_OFFSET,
  ))
  const page = matched.slice(offset, offset + limit)
  return {
    facts: page,
    total: matched.length,
    offset,
    limit,
    truncated: offset + page.length < matched.length,
    scanTruncated: truncated,
  }
}
