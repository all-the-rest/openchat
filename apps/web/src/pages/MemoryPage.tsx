import type { MemoryAuditEntry, MemoryFact } from "@openchat/contracts"
import type { CSSProperties } from "react"
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { request } from "../api/transport"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { MemoryFactRow } from "./memory/MemoryFactRow"
import { MemoryFilterControls } from "./memory/MemoryFilters"
import { MemoryPruneSection } from "./memory/MemoryPruneSection"
import { AuditView, MemoryDistinctionCards, OwnNotesSection, Th } from "./memory/MemorySections"
import { useMemoryArchiveSearch } from "./memory/useMemoryArchiveSearch"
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

type LoadStatus = "loading" | "ready" | "error"

// Narrowest 288 pt column (`max-w-[1100px] px-4` at 320 px). Mirrored in
// `memory_page_header_copy.rs`: 13 heading cols (22.15 pt/col ≥ full-width 21 px
// em of --text-xl 1.3125rem), 20 desc cols (14.40 pt/col ≥ full-width 14 px em).
const HEADING_COLUMNS = 13
const DESCRIPTION_COLUMNS = 20
export const MEMORY_PAGE_HEADER_COPY_MIN_SEAT = 54
export const MEMORY_PAGE_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `memory_page_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function memoryPageHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = 30 * lines(headingText, HEADING_COLUMNS) + 4 + 20 * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > MEMORY_PAGE_HEADER_COPY_MAX_SEAT ? null : Math.max(MEMORY_PAGE_HEADER_COPY_MIN_SEAT, required)
}

/** `/memory` inside the app shell: browse, override, audit and export. */
export function MemoryPage() {
  const t = useT()
  const [facts, setFacts] = useState<MemoryFact[]>([])
  const [audit, setAudit] = useState<MemoryAuditEntry[]>([])
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [filters, setFilters] = useState<MemoryFilters>(EMPTY_MEMORY_FILTERS)
  const archiveSearch = useMemoryArchiveSearch(filters)
  const [jumpMessage, setJumpMessage] = useState("")
  const [pendingJump, setPendingJump] = useState<string | null>(null)
  const [settledShown, setSettledShown] = useState<number | null>(null)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const archiveHeadingRef = useRef<HTMLHeadingElement | null>(null)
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
    if (archiveSearch.mode === "full") archiveSearch.refresh()
  }

  const fullActive = archiveSearch.mode === "full" && archiveSearch.result !== null
  const viewFacts = fullActive ? archiveSearch.result!.facts : facts
  const actors = useMemo(() => actorByFactId(audit, viewFacts), [audit, viewFacts])
  const supersededBy = useMemo(() => supersededByMap(viewFacts), [viewFacts])
  const visible = useMemo(() => filterFacts(facts, filters, Date.now()), [facts, filters])
  const shownFacts = fullActive ? viewFacts : visible
  const factsById = useMemo(
    () => new Map([...facts, ...(archiveSearch.result?.facts ?? [])].map((fact) => [fact.id, fact])),
    [facts, archiveSearch.result],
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
  // plainly that the fact is outside the shown facts and focus the search).
  // In full-archive mode wait for the server answer first.
  useEffect(() => {
    if (!pendingJump) return
    if (archiveSearch.mode === "full" && archiveSearch.status === "loading") return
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
  }, [pendingJump, shownFacts, archiveSearch.mode, archiveSearch.status, excerptFor, t])

  const jumpToFact = useCallback((id: string) => {
    setFilters({ ...EMPTY_MEMORY_FILTERS, search: id })
    setPendingJump(id)
  }, [])

  // A confirmed delete closes its panel; focus must never fall to <body>.
  // Land on the next visible row's Edit (falling back to the previous row,
  // then the Archive heading) once the reload settles.
  const handleDeleteConfirmed = useCallback((id: string) => {
    const index = shownFacts.findIndex((fact) => fact.id === id)
    const candidates = [shownFacts[index + 1]?.id, shownFacts[index - 1]?.id]
      .filter((value): value is string => Boolean(value))
    setPendingDeleteFocus(candidates)
    void load(false)
    if (archiveSearch.mode === "full") archiveSearch.refresh()
  }, [shownFacts, load, archiveSearch])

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
  }, [pendingDeleteFocus, shownFacts])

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
  const countText = status === "ready" && facts.length > 0
    ? fullActive && archiveSearch.result
      ? t("memory.search.showing", {
          shown: archiveSearch.result.facts.length,
          total: archiveSearch.result.total,
        })
      : settledShown !== null
        ? t("memory.filter.showingWindow", {
            shown: settledShown,
            total: facts.length,
          })
        : ""
    : ""

  const headingText = t("memory.title")
  const descriptionText = t("memory.description")
  const headerSeat = memoryPageHeaderCopySeat(headingText, descriptionText)
  const headerSeatStyle = {
    "--memory-page-header-copy-seat": `${headerSeat ?? 0}px`,
  } as CSSProperties

  return (
    <div className="mx-auto w-full max-w-[1100px] px-4 py-6">
      <div
        className={headerSeat === null ? "" : "relative min-h-[var(--memory-page-header-copy-seat)]"}
        style={headerSeatStyle}
      >
        <h1 className="text-xl font-semibold break-words">{headingText}</h1>
        <p className="mt-1 text-sm text-muted break-words">{descriptionText}</p>
        {headerSeat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--memory-page-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-memory-page-header-copy"
              props={{ headingText, descriptionText, seat: headerSeat }}
              className="h-[var(--memory-page-header-copy-seat)] w-full"
            />
          </div>
        )}
      </div>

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
      {/* Delete-all (#109) is the only complete removal path today: it wipes
          facts, audit and index for the deployment. Export is the mitigation,
          so the warning sits next to it. */}
      <p data-testid="memory-data-notice" className="mt-2 max-w-3xl text-xs text-muted">
        {t("memory.dataNotice")}{" "}
        <Link to="/settings/data" data-testid="memory-data-settings-link" className="underline">
          {t("memory.dataNoticeLink")}
        </Link>
      </p>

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

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              data-testid="memory-search-full"
              aria-busy={archiveSearch.status === "loading"}
              onClick={() => {
                if (archiveSearch.status === "loading") return
                if (archiveSearch.mode === "full") archiveSearch.retry()
                else archiveSearch.start()
              }}
              className="btn btn-outline btn-sm pointer-coarse:min-h-11"
            >
              {t("memory.search.button")}
            </button>
            {archiveSearch.mode === "full" ? (
              <button
                type="button"
                data-testid="memory-search-exit"
                onClick={archiveSearch.exit}
                className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
              >
                {t("memory.search.exit")}
              </button>
            ) : null}
          </div>
          <p
            role="status"
            aria-live="polite"
            data-testid="memory-search-status"
            className={`mt-2 text-xs ${archiveSearch.status === "error" ? "text-error" : "text-muted"}`}
          >
            {archiveSearch.status === "loading"
              ? t("memory.search.loading")
              : archiveSearch.status === "error"
                ? t("memory.search.failed")
                : ""}
          </p>
          {fullActive && archiveSearch.result?.truncated ? (
            <p data-testid="memory-search-truncated" className="mt-1 text-xs text-secondary">
              {t("memory.search.truncated")}
            </p>
          ) : null}
          {fullActive && archiveSearch.result?.scanTruncated ? (
            <p data-testid="memory-search-scan-truncated" className="mt-1 text-xs text-secondary">
              {t("memory.search.scanTruncated")}
            </p>
          ) : null}

          <section className="mt-4">
            <h2 ref={archiveHeadingRef} tabIndex={-1} data-testid="memory-archive-heading" className="text-sm font-semibold text-secondary">
              {t("memory.archiveHeading")}
            </h2>
            {shownFacts.length === 0 ? (
              <p data-testid="memory-no-matches" className="mt-4 text-sm text-muted">
                {fullActive ? t("memory.search.noMatches") : t("memory.filter.noMatches")}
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
                    {shownFacts.map((fact) => (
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

          {shownFacts.some((fact) => fact.scope === "own") ? (
            <OwnNotesSection facts={shownFacts.filter((fact) => fact.scope === "own")} nowMs={Date.now()} />
          ) : null}
        </>
      )}

      {status === "ready" ? <MemoryPruneSection onApplied={onChanged} /> : null}

      {status === "ready" ? <AuditView entries={audit} /> : null}
    </div>
  )
}
