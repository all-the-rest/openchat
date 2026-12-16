import type { SessionInfo } from "@openchat/contracts"
import { useMemo } from "react"
import { MessageIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { groupSessions } from "../chat/session-groups"

/** Spec 15 MV-05: at most three suggestions below the landing composer. */
export const MAX_LANDING_SUGGESTIONS = 3

/**
 * Suggestion titles derived from the already-loaded local session list
 * (`SessionsProvider`, fetched for the sidebar — no new endpoint, no
 * account-derived signal; see docs/implementation/44-landing-suggestions.md).
 *
 * Rules: top-level chats only (the sidebar's grouping, so subagent children
 * never surface as their own suggestion), archived chats excluded,
 * most-recently-updated first, empty/whitespace titles skipped, exact-title
 * duplicates removed, capped at three. Titles are trimmed before use.
 */
export function landingSuggestionTitles(sessions: readonly SessionInfo[]): string[] {
  const roots = groupSessions(sessions.filter((session) => !session.archived))
    .map((group) => group.session)
    .sort((left, right) => right.updated - left.updated)
  const seen = new Set<string>()
  const titles: string[] = []
  for (const session of roots) {
    const title = session.title.trim()
    if (title.length === 0 || seen.has(title)) continue
    seen.add(title)
    titles.push(title)
    if (titles.length === MAX_LANDING_SUGGESTIONS) break
  }
  return titles
}

export interface LandingSuggestionsProps {
  /** Sessions already loaded by `SessionsProvider` for the sidebar. */
  sessions: readonly SessionInfo[]
  /**
   * True while the list is loading or failed to load: render nothing
   * (omission until known — no skeleton, no empty box, no error UI;
   * suggestions are decorative).
   */
  unavailable?: boolean
  /** Fill the composer draft with the chosen title; never sends. */
  onSelect(text: string): void
}

/**
 * Landing suggestion chips/rows (spec 15 MV-05): below the composer, zero to
 * three items. Zero items render nothing at all — no container, no landmark —
 * so a fresh profile (no sessions) stays clean. Below 640 px the items are
 * full-width 52 px rows; at `sm` and up they are auto-width 52 px chips in
 * the 768 px landing column. Each item is a real button whose accessible
 * name contains the visible title; activating it (click, tap, or Enter/Space
 * natively) fills the draft only.
 */
export function LandingSuggestions({ sessions, unavailable = false, onSelect }: LandingSuggestionsProps) {
  const t = useT()
  const titles = useMemo(
    () => (unavailable ? [] : landingSuggestionTitles(sessions)),
    [sessions, unavailable],
  )

  if (titles.length === 0) return null

  return (
    <div data-testid="landing-suggestions" className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
      {titles.map((title) => (
        <button
          key={title}
          type="button"
          data-testid="landing-suggestion"
          aria-label={t("landing.suggestionUse", { title })}
          onClick={() => onSelect(title)}
          className="flex h-[52px] w-full min-w-0 items-center gap-2 rounded-card border border-subtle bg-surface px-4 text-start text-[16px] text-muted hover:bg-hover sm:w-auto sm:max-w-full"
        >
          <MessageIcon className="size-5 shrink-0" />
          <span className="min-w-0 truncate">{title}</span>
        </button>
      ))}
    </div>
  )
}
