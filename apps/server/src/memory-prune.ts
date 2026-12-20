import type { MemoryFact, MemoryFindRow } from "@openchat/contracts"
import type { MemoryFiles } from "./memory-files"
import { isExpired, pruneReason, withChecksum } from "./memory-model"

/** What the store lends the prune pass; kept narrow so the split stays testable. */
export interface PruneContext {
  /** Every current fact (last row per id). */
  all: MemoryFact[]
  now: () => Date
  files: Pick<MemoryFiles, "factsBytes" | "replaceFacts">
  logAudit: (actor: string, action: "prune", reason: string, ids: string[]) => void
  /** Rewrites `INDEX.md` after a prune changed the store. */
  refreshIndex: () => void
}

export interface PruneOptions {
  dryRun: boolean
  maxAgeDays?: number
  superseded?: boolean
  maxBytes?: number
}

/**
 * `maxBytes` fits the file budget: reason rows go first, then the oldest
 * active rows. A byte prune compacts `facts.jsonl`; a plain prune keeps
 * tombstones and compacts duplicate rows.
 */
export function pruneFacts(
  context: PruneContext,
  options: PruneOptions,
  actor: string,
): { candidates: MemoryFindRow[]; removed: string[] } {
  const { all, files } = context
  const at = context.now().getTime()
  const lineSize = (fact: MemoryFact) => Buffer.byteLength(`${JSON.stringify(fact)}\n`, "utf8")
  const candidates: MemoryFindRow[] = []
  const removedIds = new Set<string>()
  const candidateRow = (fact: MemoryFact, reason: string, score: number): MemoryFindRow => ({
    id: fact.id, kind: fact.kind, topic: fact.topic, text: fact.text,
    score, createdAt: fact.createdAt, reason,
  })
  const reasonRows = all
    .map((fact) => ({ fact, reason: pruneReason(fact, at, options) }))
    .filter((row): row is { fact: MemoryFact; reason: string } => row.reason !== undefined)
    .sort((a, b) => (a.fact.createdAt < b.fact.createdAt ? -1 : 1))
  if (options.maxBytes !== undefined) {
    const budget = options.maxBytes
    // Compaction is the baseline: one latest row per fact. Reason-based rows
    // go oldest-first until the projected file fits, then the oldest active
    // rows, so an all-active store can shrink too.
    let projected = all.reduce((sum, fact) => sum + lineSize(fact), 0)
    for (const { fact, reason } of reasonRows) {
      if (projected <= budget) break
      removedIds.add(fact.id)
      candidates.push(candidateRow(fact, reason, reason === "expired" ? 3 : reason === "superseded" ? 2 : 1))
      projected -= lineSize(fact)
    }
    if (projected > budget) {
      const oldestActive = all
        .filter((fact) => fact.status === "active" && !removedIds.has(fact.id) && !isExpired(fact, at))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      for (const fact of oldestActive) {
        removedIds.add(fact.id)
        projected -= lineSize(fact)
        candidates.push(candidateRow(fact, "over-budget", 1))
        if (projected <= budget) break
      }
    }
    // A hard budget still has to hold when superseded rows were not opted in.
    if (projected > budget) {
      const rest = all
        .filter((fact) => !removedIds.has(fact.id))
        .sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      for (const fact of rest) {
        removedIds.add(fact.id)
        projected -= lineSize(fact)
        candidates.push(candidateRow(fact, "over-budget", 1))
        if (projected <= budget) break
      }
    }
  } else {
    for (const { fact, reason } of reasonRows) {
      removedIds.add(fact.id)
      candidates.push(candidateRow(fact, reason, reason === "expired" ? 3 : reason === "superseded" ? 2 : 1))
    }
    candidates.sort((a, b) => b.score - a.score || (a.createdAt < b.createdAt ? -1 : 1))
  }
  if (options.dryRun) return { candidates, removed: [] }

  const byId = new Map(all.map((fact) => [fact.id, fact]))
  const lines: string[] = []
  for (const fact of all) {
    if (removedIds.has(fact.id)) continue
    lines.push(JSON.stringify(fact))
  }
  if (options.maxBytes === undefined) {
    // Plain prune: keep a tombstone for every removed row instead of dropping it.
    for (const id of removedIds) {
      const fact = byId.get(id)
      if (fact && fact.status !== "deleted") lines.push(JSON.stringify(withChecksum({ ...fact, status: "deleted" })))
    }
  }
  const removed = [...removedIds]
  // A byte prune also compacts when only duplicate history is over budget:
  // the projected size already fits, but the file on disk does not.
  const overBudget = options.maxBytes !== undefined && files.factsBytes() > options.maxBytes
  if (removed.length === 0 && !overBudget) return { candidates, removed }
  files.replaceFacts(lines)
  if (removed.length > 0) {
    context.logAudit(actor, "prune", `pruned ${removed.length} fact(s)`, removed)
  } else {
    context.logAudit(actor, "prune", `compacted to the ${options.maxBytes}-byte budget`, [])
  }
  context.refreshIndex()
  return { candidates, removed }
}
