import type { MemoryAuditEntry, MemoryFact } from "@openchat/contracts"

/**
 * Pure derivations for the `/memory` archive view (issue #74). Everything here
 * works only with what the BFF already returns: new facts carry a fact-level
 * `actor` (and superseding facts an optional `reason`), while legacy rows may
 * lack both; reverse supersession links are derived from `supersedes[]` and
 * `expired` is the store's own time-based status applied at read time.
 */

/** Stored status, with time-expired active rows reported as `expired`. */
export function effectiveStatus(fact: MemoryFact, nowMs: number): string {
  if (
    fact.status === "active"
    && fact.expiresAt
    && Date.parse(fact.expiresAt) <= nowMs
  ) {
    return "expired"
  }
  return fact.status
}

/**
 * Provenance actor per fact id. Fact-level `actor` is the source of truth
 * (stamped at write/update, so it survives audit-tail rotation); it wins over
 * any audit entry. Legacy rows without `actor` fall back to the audit tail
 * (oldest first), where only unambiguous authorship events attribute:
 * - a `write` entry attributes its ids (all newly created);
 * - an `update` entry attributes only the NEW id of a changed update, and
 *   only when ALL THREE hold: (a) the reason gate —
 *   `reason === "applied 1 update(s)"`, the split-logging generation's
 *   per-update reason (a confirm logs `[id]`, a changed update logs exactly
 *   `[oldId, newId]`); (b) the exact changed-pair shape `ids.length === 2`;
 *   and (c) the new fact's `supersedes` names the old id. A legacy
 *   aggregated batch entry (reason `"applied N update(s)"`, N>=2) NEVER
 *   attributes from `update` entries, whatever its id order — a reverse-
 *   order legacy pair like `[f-y, f-x]` where `f-x` superseded `f-y` in an
 *   earlier edit must not credit the confirmer with authorship. Under-
 *   attribution to `Not recorded` is the safe direction. A confirm-only
 *   update (single unchanged id) never attributes and the retired old id
 *   never attributes.
 * First authorship entry in the tail wins; a legacy fact whose creating entry
 * rotated out simply has no actor here instead of borrowing a later
 * editor's or confirmer's.
 */
export function actorByFactId(
  audit: MemoryAuditEntry[], facts: MemoryFact[],
): Map<string, string> {
  const factById = new Map(facts.map((fact) => [fact.id, fact]))
  const byId = new Map<string, string>()
  for (const fact of facts) {
    if (fact.actor) byId.set(fact.id, fact.actor)
  }
  for (const entry of audit) {
    if (!entry.actor) continue
    if (entry.action === "write") {
      for (const id of entry.ids) {
        if (!byId.has(id)) byId.set(id, entry.actor)
      }
    } else if (
      entry.action === "update"
      && entry.reason === "applied 1 update(s)"
      && entry.ids.length === 2
    ) {
      const [oldId, newId] = entry.ids as [string, string]
      if (oldId === newId || byId.has(newId)) continue
      const fact = factById.get(newId)
      if ((fact?.supersedes ?? []).includes(oldId)) byId.set(newId, entry.actor)
    }
  }
  return byId
}

/** Reverse supersession links: target id → ids of facts that superseded it. */
export function supersededByMap(facts: MemoryFact[]): Map<string, string[]> {
  const byId = new Map<string, string[]>()
  for (const fact of facts) {
    for (const target of fact.supersedes ?? []) {
      const existing = byId.get(target)
      if (existing) existing.push(fact.id)
      else byId.set(target, [fact.id])
    }
  }
  return byId
}

export interface MemoryFilters {
  kind: string
  trust: string
  status: string
  scope: string
  topicTag: string
  search: string
}

export const EMPTY_MEMORY_FILTERS: MemoryFilters = {
  kind: "",
  trust: "",
  status: "",
  scope: "",
  topicTag: "",
  search: "",
}

/**
 * Archive filtering over the already-loaded facts (all statuses). `status`
 * compares against the effective status, `scope` compares against the fact's
 * server-stamped scope (legacy rows with no scope match only "All"), the
 * topic/tag box matches the topic or any tag, and the search box matches
 * id/kind/topic/tags/text/source.
 * Matching is case-insensitive substring matching, nothing more.
 */
export function filterFacts(
  facts: MemoryFact[], filters: MemoryFilters, nowMs: number,
): MemoryFact[] {
  const topicNeedle = filters.topicTag.trim().toLowerCase()
  const searchNeedle = filters.search.trim().toLowerCase()
  return facts.filter((fact) => {
    if (filters.kind && fact.kind !== filters.kind) return false
    if (filters.trust && fact.trust !== filters.trust) return false
    if (filters.status && effectiveStatus(fact, nowMs) !== filters.status) return false
    if (filters.scope && fact.scope !== filters.scope) return false
    if (topicNeedle) {
      const topicHit = fact.topic?.toLowerCase().includes(topicNeedle) ?? false
      const tagHit = (fact.tags ?? []).some((tag) => tag.toLowerCase().includes(topicNeedle))
      if (!topicHit && !tagHit) return false
    }
    if (searchNeedle) {
      const haystack = [
        fact.id, fact.kind, fact.topic, fact.text,
        fact.source?.sessionID, fact.source?.messageID, ...(fact.tags ?? []),
      ].join("\n").toLowerCase()
      if (!haystack.includes(searchNeedle)) return false
    }
    return true
  })
}

/**
 * Actor vocabularies the backend actually emits: `agent` (the memory MCP
 * tool), `owner` (the public routes' fallback actor) and `system` (store
 * corruption notices). Everything else — a signed-in user name, a future
 * curator — is raw data, rendered bounded and never reclassified.
 */
export type ActorKind = "agent" | "owner" | "system" | "raw"

export function actorKind(actor: string): ActorKind {
  if (actor === "agent") return "agent"
  if (actor === "owner") return "owner"
  if (actor === "system") return "system"
  return "raw"
}

/** Raw actor strings are data, but unbounded audit input stays bounded here. */
export function boundRawActor(actor: string): string {
  return boundRawText(actor)
}

/** Bound any raw backend string (actor, kind, excerpt) for display. */
export function boundRawText(value: string, max = 48): string {
  return value.length > max ? `${value.slice(0, max - 1)}…` : value
}
