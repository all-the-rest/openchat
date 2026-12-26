import { type CSSProperties, type KeyboardEvent, type RefObject } from "react"
import { Link } from "react-router-dom"
import type { SearchGroup, SearchHit, SearchResponse } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { SOURCE_LABEL, STATUS_LABEL } from "./sources"
import type { SearchStatus } from "./useSearch"

// Narrowest 288 pt search column: `SearchPage` `max-w-3xl px-4` at 320 px →
// 288 pt (full width through SearchResults and GroupSection). Mirrored in
// `search_disabled_hint_copy.rs`: 22 conservative code-point columns =
// 13.09 pt/col ≥ one full-width 13 px glyph advance for `text-xs`.
const HINT_COLUMNS = 22
const HINT_LINE = 17 // --text-xs--line-height: 1.0625rem
export const SEARCH_DISABLED_HINT_COPY_MIN_SEAT = 17
export const SEARCH_DISABLED_HINT_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `search_disabled_hint_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function searchDisabledHintCopySeat(hintText: string): number | null {
  const required = HINT_LINE * Math.max(1, Math.ceil([...hintText].length / HINT_COLUMNS))
  return required > SEARCH_DISABLED_HINT_COPY_MAX_SEAT ? null : Math.max(SEARCH_DISABLED_HINT_COPY_MIN_SEAT, required)
}

// Idle prompt `py-6 text-sm text-muted` on the same 288 pt search column:
// 20 conservative code-point columns = 14.40 pt/col ≥ one full-width 14 px
// glyph advance for `text-sm`. The 24 pt top and bottom padding are included in
// the seat and mirrored by the Rune root (`.pt(24.0)` / `.pb(24.0)`).
const IDLE_PROMPT_COLUMNS = 20
const IDLE_PROMPT_LINE = 20 // --text-sm--line-height: 1.25rem
const IDLE_PROMPT_PAD_Y = 24 // py-6
export const SEARCH_IDLE_PROMPT_COPY_MIN_SEAT = 68
export const SEARCH_IDLE_PROMPT_COPY_MAX_SEAT = 200

/** Exact canvas height (including py-6) mirrored by `host_seat` in `search_idle_prompt_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function searchIdlePromptCopySeat(promptText: string): number | null {
  const required = 2 * IDLE_PROMPT_PAD_Y + IDLE_PROMPT_LINE * Math.max(1, Math.ceil([...promptText].length / IDLE_PROMPT_COLUMNS))
  return required > SEARCH_IDLE_PROMPT_COPY_MAX_SEAT ? null : Math.max(SEARCH_IDLE_PROMPT_COPY_MIN_SEAT, required)
}

function hostOf(url: string): string {
  try {
    return new URL(url).hostname
  } catch {
    return url
  }
}

function HitRow({
  hit,
  onUnarchive,
  unarchiving,
  unarchivedIDs,
}: {
  hit: SearchHit
  onUnarchive?: (sessionID: string) => void
  unarchiving?: boolean
  unarchivedIDs?: ReadonlySet<string>
}) {
  const t = useT()
  const statusLabel = hit.status ? STATUS_LABEL[hit.status] : undefined
  const title = <span className="truncate text-sm font-medium">{hit.title}</span>
  // A hit unarchived through this page loses its marker at once, before the
  // next search refresh would answer without it.
  const archived = hit.archived === true && !(hit.sessionID && unarchivedIDs?.has(hit.sessionID))
  const archivedBadge = archived ? (
    <span
      data-testid="search-archived-badge"
      className="badge badge-ghost badge-xs w-fit shrink-0"
    >
      {t("session.archivedBadge")}
    </span>
  ) : null
  const snippet = hit.snippet ? (
    <span className="line-clamp-2 text-xs text-secondary">{hit.snippet}</span>
  ) : null
  const appLine = hit.app ? (
    <span className="truncate text-xs text-muted">
      {hit.appKind === "skill"
        ? t("search.kindSkill")
        : hit.appKind === "tool"
          ? t("search.kindTool")
          : t("search.kindServer")}
      {hit.status ? ` · ${statusLabel ? t(statusLabel) : hit.status}` : ""}
    </span>
  ) : null

  if (hit.source === "chats" && hit.sessionID) {
    // The ids come from the host; encode them so a stray character in an id
    // cannot change the path shape.
    const session = encodeURIComponent(hit.sessionID)
    const to = hit.messageID
      ? `/c/${session}/${encodeURIComponent(hit.messageID)}`
      : `/c/${session}`
    return (
      <div className="flex items-stretch gap-1">
        <Link
          to={to}
          data-search-result
          data-session-id={hit.sessionID}
          className="flex flex-1 flex-col gap-0.5 rounded-row border border-subtle bg-surface px-3 py-2 hover:bg-hover pointer-coarse:min-h-11"
        >
          {title}
          {archivedBadge}
          {snippet}
        </Link>
        {archived && onUnarchive ? (
          <button
            type="button"
            data-testid="search-unarchive"
            data-session-id={hit.sessionID}
            aria-label={t("session.unarchiveTitle", { title: hit.title })}
            disabled={unarchiving}
            onClick={() => onUnarchive(hit.sessionID ?? "")}
            className="btn btn-ghost btn-sm shrink-0 pointer-coarse:min-h-11"
          >
            {t("session.unarchive")}
          </button>
        ) : null}
      </div>
    )
  }

  if (hit.source === "web" && hit.url) {
    return (
      <a
        href={hit.url}
        target="_blank"
        rel="noreferrer noopener"
        data-search-result
        className="flex flex-col gap-0.5 rounded-row border border-subtle bg-surface px-3 py-2 hover:bg-hover pointer-coarse:min-h-11"
      >
        {title}
        {snippet}
        <span className="truncate text-xs text-muted">
          {hit.provider ? `${hit.provider} · ` : ""}
          {hostOf(hit.url)}
          <span className="sr-only"> ({t("search.opensInNewTab")})</span>
        </span>
      </a>
    )
  }

  // An app hit points at the one surface where its status can be acted on.
  if (hit.source === "apps") {
    return (
      <Link
        to="/apps"
        data-search-result
        className="flex flex-col gap-0.5 rounded-row border border-subtle bg-surface px-3 py-2 hover:bg-hover pointer-coarse:min-h-11"
      >
        {title}
        {snippet}
        {appLine}
      </Link>
    )
  }

  // Workspace hits stay informational until #11 (file view) exists.
  return (
    <div
      data-search-result
      tabIndex={-1}
      className="flex flex-col gap-0.5 rounded-row border border-subtle bg-surface px-3 py-2"
    >
      {title}
      {snippet}
      {hit.path && hit.path !== hit.title ? (
        <span className="truncate text-xs text-muted">{hit.path}</span>
      ) : null}
      {appLine}
    </div>
  )
}

function GroupSection({
  group,
  onUnarchive,
  unarchiving,
  unarchivedIDs,
}: {
  group: SearchGroup
  onUnarchive?: (sessionID: string) => void
  unarchiving?: boolean
  unarchivedIDs?: ReadonlySet<string>
}) {
  const t = useT()
  const hintText = t("search.disabledHint")
  const hintSeat = searchDisabledHintCopySeat(hintText)
  const hintSeatStyle = {
    "--search-disabled-hint-copy-seat": `${hintSeat ?? 0}px`,
  } as CSSProperties
  return (
    <section aria-label={t(SOURCE_LABEL[group.source])} className="flex flex-col gap-2">
      <div className="flex items-baseline gap-2">
        <h2 className="text-sm font-semibold">{t(SOURCE_LABEL[group.source])}</h2>
        {group.state === "ok" ? (
          <span className="text-xs text-muted">
            {t("search.groupCount", { count: group.hits.length })}
          </span>
        ) : (
          <span className="text-xs text-muted">
            {group.state === "failed" ? t("search.groupFailed") : t("search.groupDisabled")}
          </span>
        )}
      </div>
      {group.state === "disabled" ? (
        <div
          className={hintSeat === null ? "" : "relative min-h-[var(--search-disabled-hint-copy-seat)]"}
          style={hintSeatStyle}
        >
          <p className="text-xs text-muted break-words">{hintText}</p>
          {hintSeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--search-disabled-hint-copy-seat)]"
            >
              <RuneSurface
                island="openchat-search-disabled-hint-copy"
                props={{ hintText, seat: hintSeat }}
                className="h-[var(--search-disabled-hint-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
      ) : null}
      {group.hits.length > 0 ? (
        <ul className="flex flex-col gap-1.5">
          {group.hits.map((hit) => (
            <li key={`${hit.source}:${hit.id}`}>
              <HitRow
                hit={hit}
                onUnarchive={onUnarchive}
                unarchiving={unarchiving}
                unarchivedIDs={unarchivedIDs}
              />
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  )
}

export interface SearchResultsProps {
  status: SearchStatus
  response: SearchResponse | null
  query: string
  onRetry: () => void
  resultsRef?: RefObject<HTMLDivElement | null>
  /** Unarchives a chat hit (MV-04); absent hides the action, not the marker. */
  onUnarchive?: (sessionID: string) => void
  unarchiving?: boolean
  /** Sessions unarchived through this page; their hits drop the marker. */
  unarchivedIDs?: ReadonlySet<string>
}

export function SearchResults({
  status,
  response,
  query,
  onRetry,
  resultsRef,
  onUnarchive,
  unarchiving,
  unarchivedIDs,
}: SearchResultsProps) {
  const t = useT()

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return
    const nodes = Array.from(
      resultsRef?.current?.querySelectorAll<HTMLElement>("[data-search-result]") ?? [],
    )
    if (nodes.length === 0) return
    event.preventDefault()
    const index = nodes.indexOf(document.activeElement as HTMLElement)
    const next =
      event.key === "ArrowDown"
        ? nodes[Math.min(nodes.length - 1, index + 1)]
        : nodes[Math.max(0, index - 1)]
    next?.focus()
  }

  if (status === "idle" || query.trim().length === 0) {
    const promptText = t("search.prompt")
    const promptSeat = searchIdlePromptCopySeat(promptText)
    const promptSeatStyle = {
      "--search-idle-prompt-copy-seat": `${promptSeat ?? 0}px`,
    } as CSSProperties
    return (
      <div
        className={promptSeat === null ? "" : "relative min-h-[var(--search-idle-prompt-copy-seat)]"}
        style={promptSeatStyle}
      >
        <p className="py-6 text-sm text-muted break-words">{promptText}</p>
        {promptSeat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--search-idle-prompt-copy-seat)]"
          >
            <RuneSurface
              island="openchat-search-idle-prompt-copy"
              props={{ promptText, seat: promptSeat }}
              className="h-[var(--search-idle-prompt-copy-seat)] w-full"
            />
          </div>
        )}
      </div>
    )
  }

  if (status === "error") {
    return (
      <div role="alert" className="flex flex-col items-start gap-2 py-4 text-sm">
        <p className="text-error">{t("search.failed")}</p>
        <button type="button" onClick={onRetry} className="btn btn-sm pointer-coarse:min-h-11">
          {t("search.retry")}
        </button>
      </div>
    )
  }

  if (status === "loading" && !response) {
    return (
      <div className="flex flex-col gap-2 py-2" aria-hidden="true">
        <div className="skeleton h-4 w-1/3" />
        <div className="skeleton h-12 w-full" />
        <div className="skeleton h-12 w-full" />
      </div>
    )
  }

  if (!response) return null

  const total = response.groups.reduce((sum, group) => sum + group.hits.length, 0)
  // Groups are worth a heading when they carry hits or say something about the
  // query (failed/disabled). All-ok-and-empty groups would only repeat the
  // "no results" line once per source.
  const showGroups = response.groups.some(
    (group) => group.state !== "ok" || group.hits.length > 0,
  )

  return (
    <div
      ref={resultsRef}
      onKeyDown={onKeyDown}
      aria-busy={status === "loading"}
      className="flex flex-col gap-6"
    >
      <p className="text-xs text-muted" role="status" aria-live="polite">
        {total === 0
          ? t("search.noResults", { query: response.query })
          : t("search.resultCount", { count: total, query: response.query })}
      </p>
      {showGroups
        ? response.groups.map((group) => (
            <GroupSection
              key={group.source}
              group={group}
              onUnarchive={onUnarchive}
              unarchiving={unarchiving}
              unarchivedIDs={unarchivedIDs}
            />
          ))
        : null}
    </div>
  )
}
