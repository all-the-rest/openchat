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
  /**
   * Inert while the landing composer cannot accept a fill (#103): a create
   * is in flight, or offline (the composer field is disabled offline).
   * Rendered as `aria-disabled` so a focused chip keeps focus when the busy
   * state flips under it; activation is a no-op in that state either way.
   */
  disabled?: boolean
  /**
   * Id of the existing element that explains the disabled state (A3: the
   * composer's offline hint, or the landing page's sr-only "Sending…"
   * status while a create is in flight). Wired as `aria-describedby` only
   * while disabled, so the reason is announced with the chip, not just
   * the dimming.
   */
  statusId?: string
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
export function LandingSuggestions({
  sessions,
  unavailable = false,
  onSelect,
  disabled = false,
  statusId,
}: LandingSuggestionsProps) {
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
          aria-disabled={disabled || undefined}
          aria-describedby={disabled && statusId ? statusId : undefined}
          title={title}
          onClick={() => {
            if (!disabled) onSelect(title)
          }}
          className={`flex h-[52px] w-full min-w-0 items-center gap-2 rounded-card border border-subtle bg-surface px-4 text-start text-[16px] text-muted sm:w-auto sm:max-w-full ${
            disabled ? "cursor-not-allowed opacity-60" : "hover:bg-hover"
          }`}
        >
          <MessageIcon className="size-5 shrink-0" />
          {/* Full title on hover (#103 a11y): the visible label truncates on
              narrow widths, so same-prefix titles need a non-layout way to
              tell them apart; the accessible name above already carries it
              for assistive tech, and a tap fills the full text to edit. */}
          <span className="min-w-0 truncate" title={title}>
            {title}
          </span>
        </button>
      ))}
    </div>
  )
}
