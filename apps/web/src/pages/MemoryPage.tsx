import type { MemoryAuditEntry, MemoryFact, MemoryFindRow } from "@openchat/contracts"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { request } from "../api/transport"
import { useT } from "../i18n/provider"
import { MemoryFactRow } from "./memory/MemoryFactRow"
import { MemoryFilterControls } from "./memory/MemoryFilters"
import { pruneReasonLabel } from "./memory/memory-labels"
import { AuditView, MemoryDistinctionCards, Th } from "./memory/MemorySections"
import {
  EMPTY_MEMORY_FILTERS, actorByFactId, boundRawText, filterFacts, supersededByMap,
  type MemoryFilters,
} from "./memory/memory-view"

/**
 * `/memory` owner override (issue #74): the shared fact store as an archive —
 * filterable by kind/trust/status/topic/search, with per-row actor and
 * supersession chain, a prune dry-run preview and the export/audit views.
 * Three distinctions the store itself does not record are explained honestly
 * in cards instead of being guessed: this backend marks no fact as the
 * always-on agent's own note, and past chats are context, not memory.
 * Fact text is untrusted data, always rendered as plain React text.
 */
interface MemoryResponse {
  facts: MemoryFact[]
  audit: MemoryAuditEntry[]
  index: string
}

interface PrunePreviewResponse {
  candidates: MemoryFindRow[]
  candidatesTotal?: number
  truncated?: boolean
}

type LoadStatus = "loading" | "ready" | "error"
type PruneStatus = "idle" | "loading" | "ready" | "error"


/** `/memory` inside the app shell: browse, override, audit and export. */
export function MemoryPage() {
  const t = useT()
  const [facts, setFacts] = useState<MemoryFact[]>([])
  const [audit, setAudit] = useState<MemoryAuditEntry[]>([])
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [filters, setFilters] = useState<MemoryFilters>(EMPTY_MEMORY_FILTERS)
  const [pruneStatus, setPruneStatus] = useState<PruneStatus>("idle")
  const [candidates, setCandidates] = useState<MemoryFindRow[]>([])
  const [pruneTotal, setPruneTotal] = useState(0)
  const [pruneTruncated, setPruneTruncated] = useState(false)
  const [pruneMessage, setPruneMessage] = useState("")
  const [jumpMessage, setJumpMessage] = useState("")
  const [pendingJump, setPendingJump] = useState<string | null>(null)
  const [settledShown, setSettledShown] = useState<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const previewButtonRef = useRef<HTMLButtonElement | null>(null)
  const pruneStatusRef = useRef<HTMLParagraphElement | null>(null)
  const archiveHeadingRef = useRef<HTMLHeadingElement | null>(null)
  const pruneParked = useRef(false)
  /** Candidate ids (next, then previous visible row) to focus after a confirmed delete. */
  const [pendingDeleteFocus, setPendingDeleteFocus] = useState<string[] | null>(null)

  const load = useCallback((showLoading: boolean) => {
    if (showLoading) setStatus("loading")
    return request<MemoryResponse>("/api/memory").then(
      (response) => {
        setFacts(response.facts ?? [])
        setAudit(response.audit ?? [])
        setStatus("ready")
      },
      () => setStatus("error"),
    )
  }, [])

  useEffect(() => {
    void load(true)
  }, [load])

  const onChanged = () => {
    void load(false)
  }

  const actors = useMemo(() => actorByFactId(audit, facts), [audit, facts])
  const supersededBy = useMemo(() => supersededByMap(facts), [facts])
  const visible = useMemo(() => filterFacts(facts, filters, Date.now()), [facts, filters])
  const factsById = useMemo(
    () => new Map(facts.map((fact) => [fact.id, fact])),
    [facts],
  )
  const excerptFor = useCallback(
    (id: string) => boundRawText(factsById.get(id)?.text ?? id, 60),
    [factsById],
  )

  // Count announcements settle first: the visible count updates only after
  // typing stops for a beat, and an unchanged count never re-announces.
  useEffect(() => {
    if (status !== "ready") return
    const timer = setTimeout(() => {
      setSettledShown((previous) => (previous === visible.length ? previous : visible.length))
    }, 400)
    return () => clearTimeout(timer)
  }, [status, visible.length])

  // Chain jumps land after the filter commit: focus the target row (or say
  // plainly that the fact is outside the loaded facts and focus the search).
  useEffect(() => {
    if (!pendingJump) return
    const id = pendingJump
    setPendingJump(null)
    const selectorId = id.replace(/["\\]/g, "\\$&")
    const row = document.querySelector(`[data-fact-id="${selectorId}"]`)
    if (row) {
      const editButton = row.querySelector<HTMLElement>('[data-testid="memory-edit"]')
      ;(editButton ?? (row as HTMLElement)).focus()
      setJumpMessage(t("memory.jump.found", { id, excerpt: excerptFor(id) }))
    } else {
      setJumpMessage(t("memory.jump.notFound"))
      searchInputRef.current?.focus()
    }
  }, [pendingJump, visible, excerptFor, t])

  // Prune settle: announce the outcome in the always-mounted status region
  // and restore focus to the Preview button when it was parked/displaced.
  useEffect(() => {
    if (!pruneParked.current) return
    if (pruneStatus !== "ready" && pruneStatus !== "error") return
    pruneParked.current = false
    setPruneMessage(
      pruneStatus === "error"
        ? t("memory.prune.failed")
        : pruneTotal === 0
          ? t("memory.prune.empty")
          : t("memory.prune.announced", { count: pruneTotal }),
    )
    const active = document.activeElement
    if (active === pruneStatusRef.current || active === document.body || active === null) {
      previewButtonRef.current?.focus()
    }
  }, [pruneStatus, pruneTotal, t])

  const jumpToFact = useCallback((id: string) => {
    setFilters({ ...EMPTY_MEMORY_FILTERS, search: id })
    setPendingJump(id)
  }, [])

  // A confirmed delete closes its panel; focus must never fall to <body>.
  // Land on the next visible row's Edit (falling back to the previous row,
  // then the Archive heading) once the reload settles.
  const handleDeleteConfirmed = useCallback((id: string) => {
    const index = visible.findIndex((fact) => fact.id === id)
    const candidates = [visible[index + 1]?.id, visible[index - 1]?.id]
      .filter((value): value is string => Boolean(value))
    setPendingDeleteFocus(candidates)
    void load(false)
  }, [visible, load])

  useEffect(() => {
    if (!pendingDeleteFocus) return
    const candidates = pendingDeleteFocus
    setPendingDeleteFocus(null)
    for (const id of candidates) {
      const row = document.querySelector(`[data-fact-id="${id.replace(/["\\]/g, "\\$&")}"]`)
      const target = row?.querySelector<HTMLElement>('[data-testid="memory-edit"]') ?? (row as HTMLElement | null)
      if (target) {
        target.focus()
        return
      }
    }
    archiveHeadingRef.current?.focus()
  }, [pendingDeleteFocus, facts])

  const previewPrune = async () => {
    if (pruneStatus === "loading") return
    setPruneStatus("loading")
    pruneParked.current = true
    pruneStatusRef.current?.focus()
    try {
      const response = await request<PrunePreviewResponse>("/api/memory/prune-preview", {
        method: "POST",
        body: JSON.stringify({ superseded: true }),
      })
      setCandidates(response.candidates ?? [])
      setPruneTotal(response.candidatesTotal ?? (response.candidates?.length ?? 0))
      setPruneTruncated(response.truncated ?? false)
      setPruneStatus("ready")
    } catch {
      setPruneStatus("error")
    }
  }

  const setFilter = (patch: Partial<MemoryFilters>) =>
    setFilters((current) => ({ ...current, ...patch }))

  const anyFilterActive = Object.values(filters).some((value) => value !== "")
  const clearFilters = () => {
    setFilters(EMPTY_MEMORY_FILTERS)
    searchInputRef.current?.focus()
  }

  // The displayed count is the SETTLED count only: narrowing a filter does
  // not drop it immediately (no Math.min shortcut) — it steps down once,
  // after typing settles, in both directions.
  const countText = status === "ready" && facts.length > 0 && settledShown !== null
    ? t("memory.filter.showingWindow", {
        shown: settledShown,
        total: facts.length,
      })
    : ""

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6">
      <h1 className="text-xl font-semibold">{t("memory.title")}</h1>
      <p className="mt-1 text-sm text-muted">{t("memory.description")}</p>

      <MemoryDistinctionCards />

      <div className="mt-4 flex items-center gap-2">
        <a
          href="/api/memory/export"
          download
          data-testid="memory-export"
          className="btn btn-outline btn-sm pointer-coarse:min-h-11"
        >
          {t("memory.export")}
        </a>
      </div>

      <p role="status" data-testid="memory-showing" className="mt-3 text-xs text-muted">
        {countText}
      </p>
      <p role="status" aria-live="polite" data-testid="memory-jump-announcement" className="sr-only">
        {jumpMessage}
      </p>

      {status === "loading" ? (
        <div data-testid="memory-loading" className="mt-6 flex items-center gap-2 text-sm text-muted">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("memory.loading")}
        </div>
      ) : status === "error" ? (
        <div data-testid="memory-error" role="alert" className="mt-6 text-sm text-error">
          <p>{t("memory.loadFailed")}</p>
          <button
            type="button"
            onClick={() => void load(true)}
            className="btn btn-outline btn-sm pointer-coarse:min-h-11 mt-2"
          >
            {t("memory.retry")}
          </button>
        </div>
      ) : facts.length === 0 ? (
        <p data-testid="memory-empty" className="mt-6 text-sm text-muted">
          {t("memory.empty")}
        </p>
      ) : (
        <>
          <MemoryFilterControls
            filters={filters}
            onPatch={setFilter}
            anyActive={anyFilterActive}
            onClear={clearFilters}
            searchRef={searchInputRef}
          />

          <section className="mt-4">
            <h2 ref={archiveHeadingRef} tabIndex={-1} data-testid="memory-archive-heading" className="text-sm font-semibold text-secondary">
              {t("memory.archiveHeading")}
            </h2>
            {visible.length === 0 ? (
              <p data-testid="memory-no-matches" className="mt-4 text-sm text-muted">
                {t("memory.filter.noMatches")}
              </p>
            ) : (
              <div
                role="region"
                tabIndex={0}
                aria-label={t("memory.archiveHeading")}
                data-testid="memory-archive-region"
                className="mt-2 overflow-x-auto"
              >
                <table className="w-full border-collapse text-start">
                  <caption className="sr-only">{t("memory.archiveHeading")}</caption>
                  <thead>
                    <tr className="border-b border-subtle text-xs uppercase text-muted">
                      <Th label={t("memory.col.id")} />
                      <Th label={t("memory.col.kind")} />
                      <Th label={t("memory.col.topic")} />
                      <Th label={t("memory.col.status")} />
                      <Th label={t("memory.col.trust")} />
                      <Th label={t("memory.col.actor")} />
                      <Th label={t("memory.col.text")} />
                      <Th label={t("memory.col.source")} />
                      <Th label={t("memory.col.created")} />
                      <Th label={t("memory.col.confirmed")} />
                      <Th label={t("memory.col.expires")} />
                      <Th label={t("memory.col.actions")} />
                    </tr>
                  </thead>
                  <tbody>
                    {visible.map((fact) => (
                      <MemoryFactRow
                        key={fact.id}
                        fact={fact}
                        actor={actors.get(fact.id)}
                        supersededBy={supersededBy.get(fact.id) ?? []}
                        nowMs={Date.now()}
                        onChanged={onChanged}
                        onDeleteConfirmed={handleDeleteConfirmed}
                        onJumpTo={jumpToFact}
                        excerptFor={excerptFor}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </>
      )}

      {status === "ready" ? (
        <section
          data-testid="memory-prune"
          className="mt-8 rounded-row border border-subtle p-3"
        >
          <h2 className="text-sm font-semibold text-secondary">{t("memory.prune.heading")}</h2>
          <p className="mt-1 text-sm text-muted">{t("memory.prune.note")}</p>
          <p
            ref={pruneStatusRef}
            role="status"
            aria-live="polite"
            tabIndex={-1}
            data-testid="memory-prune-status"
            className="sr-only"
          >
            {pruneMessage}
          </p>
          <button
            ref={previewButtonRef}
            type="button"
            data-testid="memory-prune-preview"
            onClick={() => void previewPrune()}
            disabled={pruneStatus === "loading"}
            className="btn btn-outline btn-sm pointer-coarse:min-h-11 mt-2"
          >
            {t("memory.prune.preview")}
          </button>
          {pruneStatus === "error" ? (
            // Visible text only: the sr-only status region above already
            // carries the same message as the single live announcement.
            <p className="mt-2 text-sm text-error">
              {t("memory.prune.failed")}
            </p>
          ) : pruneStatus === "ready" ? (
            candidates.length === 0 ? (
              <p className="mt-2 text-sm text-muted">{t("memory.prune.empty")}</p>
            ) : (
              <>
                {pruneTruncated ? (
                  <p data-testid="memory-prune-showing" className="mt-2 text-xs text-muted">
                    {t("memory.prune.showing", { shown: candidates.length, total: pruneTotal })}
                  </p>
                ) : null}
                <div role="region" tabIndex={0} aria-label={t("memory.prune.heading")} className="mt-3 overflow-x-auto">
                  <table className="w-full border-collapse text-start text-sm">
                    <caption className="sr-only">{t("memory.prune.heading")}</caption>
                    <thead>
                      <tr className="border-b border-subtle text-start text-xs uppercase text-muted">
                        <Th label={t("memory.col.id")} />
                        <Th label={t("memory.col.topic")} />
                        <Th label={t("memory.audit.reason")} />
                      </tr>
                    </thead>
                    <tbody>
                      {candidates.map((candidate) => (
                        <tr
                          key={candidate.id}
                          data-testid="memory-prune-candidate"
                          className="border-b border-subtle"
                        >
                          <td className="break-words px-2 py-1 font-mono text-xs">{candidate.id}</td>
                          <td className="px-2 py-1">{candidate.topic}</td>
                          <td className="px-2 py-1">{pruneReasonLabel(t, candidate.reason)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )
          ) : null}
        </section>
      ) : null}

      {status === "ready" ? <AuditView entries={audit} /> : null}
    </div>
  )
}
