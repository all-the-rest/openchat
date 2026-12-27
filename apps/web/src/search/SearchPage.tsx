import { useEffect, useRef, useState, type CSSProperties, type KeyboardEvent } from "react"
import { useSearchParams } from "react-router-dom"
import { SEARCH_SOURCES } from "@openchat/contracts"
import type { SearchSource } from "@openchat/contracts"
import { useSessions } from "../chat/sessions"
import { SearchIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { SearchResults } from "./SearchResults"
import { SOURCE_LABEL } from "./sources"
import { useSearch } from "./useSearch"

// Narrowest 288 pt search column: `max-w-3xl px-4` at 320 px → 288 pt (the
// conditional no-sources note is full width). Mirrored in
// `search_no_sources_copy.rs`: 20 conservative code-point columns =
// 14.40 pt/col ≥ one full-width 14 px glyph advance for `text-sm`.
const NOTE_COLUMNS = 20
const NOTE_LINE = 20 // --text-sm--line-height: 1.25rem
export const SEARCH_NO_SOURCES_COPY_MIN_SEAT = 20
export const SEARCH_NO_SOURCES_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `search_no_sources_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function searchNoSourcesCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > SEARCH_NO_SOURCES_COPY_MAX_SEAT ? null : Math.max(SEARCH_NO_SOURCES_COPY_MIN_SEAT, required)
}

/** `scope=all` is the multi-source surface; bare `/search` stays chat-only. */
function initialSelection(scope: string | null): SearchSource[] {
  return scope === "all" ? [...SEARCH_SOURCES] : ["chats"]
}

/**
 * `/search?scope=all&q=…` — one query, grouped by source (spec 02).
 *
 * `q` lives in the URL, so the input is derived from it: typing writes the URL,
 * reloading restores the query, and a shared link works. The source selection
 * stays local; a source the host cannot query is disabled, never dropped from
 * the user's choice behind their back.
 */
export function SearchPage() {
  const t = useT()
  const noSourcesText = t("search.noSources")
  const noSourcesSeat = searchNoSourcesCopySeat(noSourcesText)
  const noSourcesSeatStyle = {
    "--search-no-sources-copy-seat": `${noSourcesSeat ?? 0}px`,
  } as CSSProperties
  const [params, setParams] = useSearchParams()
  const query = params.get("q") ?? ""
  const [selected, setSelected] = useState<SearchSource[]>(() =>
    initialSelection(params.get("scope")),
  )
  const search = useSearch(query, selected)
  const resultsRef = useRef<HTMLDivElement>(null)
  const { setFlags } = useSessions()
  const [unarchiving, setUnarchiving] = useState(false)
  const [unarchivedIDs, setUnarchivedIDs] = useState<ReadonlySet<string>>(new Set())
  const [unarchiveFailed, setUnarchiveFailed] = useState(false)

  // Unarchiving from a hit updates the shared session list (and with it the
  // sidebar sections); the hit drops its marker here at once, and a failure
  // says so instead of failing silently.
  const unarchive = async (sessionID: string) => {
    if (unarchiving || sessionID.length === 0) return
    setUnarchiving(true)
    setUnarchiveFailed(false)
    try {
      await setFlags(sessionID, { archived: false })
      setUnarchivedIDs((current) => new Set(current).add(sessionID))
      // Success unmounts the focused Unarchive button with the marker; park
      // focus on the hit's title link (it stays) instead of dropping to <body>.
      Array.from(resultsRef.current?.querySelectorAll<HTMLElement>("a[data-session-id]") ?? [])
        .find((link) => link.dataset.sessionId === sessionID)
        ?.focus()
    } catch {
      setUnarchiveFailed(true)
    } finally {
      setUnarchiving(false)
    }
  }

  // `scope` is part of the URL, so a same-route change (sidebar entry,
  // address bar) applies the new preset. Toggling never rewrites `scope`.
  const scope = params.get("scope")
  useEffect(() => {
    setSelected(initialSelection(scope))
  }, [scope])

  const setQuery = (value: string) => {
    const next = new URLSearchParams(params)
    if (value.trim().length === 0) next.delete("q")
    else next.set("q", value)
    setParams(next, { replace: true })
  }

  const toggle = (source: SearchSource) => {
    setSelected((previous) => {
      if (previous.includes(source)) {
        // Never leave the fieldset empty: with no source there is nothing to
        // query and the user would just see an empty result page.
        if (previous.length === 1) return previous
        return previous.filter((entry) => entry !== source)
      }
      // Keep the canonical order so toggling never reorders the groups.
      return SEARCH_SOURCES.filter((entry) => entry === source || previous.includes(entry))
    })
  }

  const requestable = selected.filter((source) => search.available.includes(source))
  const canToggleOff = (source: SearchSource) =>
    requestable.includes(source) ? requestable.length > 1 : true

  const onSearchKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== "ArrowDown") return
    const first = resultsRef.current?.querySelector<HTMLElement>("[data-search-result]")
    if (!first) return
    event.preventDefault()
    first.focus()
  }

  return (
    <div
      data-testid="search-scroll-container"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto flex w-full max-w-3xl flex-col gap-5 px-4 py-6">
        <header className="flex flex-col gap-1">
          <h1 className="text-lg font-semibold">{t("search.title")}</h1>
          <p className="text-sm text-muted">{t("search.description")}</p>
        </header>

        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault()
            search.submit()
          }}
        >
          <label htmlFor="search-query" className="sr-only">
            {t("search.label")}
          </label>
          <div className="relative flex items-center rounded-composer border border-strong bg-surface focus-within:border-focus-ring">
            <SearchIcon className="pointer-events-none absolute start-3 size-4 text-muted" />
            <input
              id="search-query"
              name="q"
              type="search"
              autoFocus
              maxLength={200}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              onKeyDown={onSearchKeyDown}
              placeholder={t("search.placeholder")}
              className="w-full bg-transparent py-2.5 ps-10 pe-3 text-sm outline-none placeholder:text-muted"
            />
          </div>
          {search.uncommitted && selected.includes("web") && search.available.includes("web") ? (
            <p className="mt-1 text-xs text-muted">{t("search.webHint")}</p>
          ) : null}
        </form>

        <fieldset className="flex flex-col gap-2">
          <legend className="text-xs font-medium uppercase tracking-wide text-muted">
            {t("search.sources")}
          </legend>
          <div className="flex flex-wrap gap-2">
            {SEARCH_SOURCES.map((source) => {
              const available = search.available.includes(source)
              const checked = available && selected.includes(source)
              return (
                <label
                  key={source}
                  title={
                    available && !canToggleOff(source) ? t("search.lastSource") : undefined
                  }
                  className={`flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs ${
                    available
                      ? "border-subtle bg-surface"
                      : "border-subtle bg-surface text-muted opacity-60"
                  }`}
                >
                  <input
                    type="checkbox"
                    className="checkbox checkbox-xs"
                    checked={checked}
                    disabled={!available || (checked && !canToggleOff(source))}
                    onChange={() => toggle(source)}
                    data-testid={`search-source-${source}`}
                  />
                  <span>{t(SOURCE_LABEL[source])}</span>
                  {!available ? (
                    <span className="text-muted">({t("search.unavailable")})</span>
                  ) : null}
                </label>
              )
            })}
          </div>
        </fieldset>

        {unarchiveFailed ? (
          <p role="alert" className="text-sm text-error">
            {t("session.unarchiveFailed")}
          </p>
        ) : null}
        {query.trim().length > 0 && requestable.length === 0 ? (
          <div
            className={noSourcesSeat === null ? "" : "relative min-h-[var(--search-no-sources-copy-seat)]"}
            style={noSourcesSeatStyle}
          >
            <p className="text-sm text-muted break-words">{noSourcesText}</p>
            {noSourcesSeat === null ? null : (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-[var(--search-no-sources-copy-seat)]"
              >
                <RuneSurface
                  island="openchat-search-no-sources-copy"
                  props={{ noteText: noSourcesText, seat: noSourcesSeat }}
                  className="h-[var(--search-no-sources-copy-seat)] w-full"
                />
              </div>
            )}
          </div>
        ) : (
          <SearchResults
            resultsRef={resultsRef}
            status={search.status}
            response={search.response}
            query={query}
            onRetry={search.retry}
            onUnarchive={(sessionID) => void unarchive(sessionID)}
            unarchiving={unarchiving}
            unarchivedIDs={unarchivedIDs}
          />
        )}
      </div>
    </div>
  )
}
