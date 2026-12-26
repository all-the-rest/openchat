import type { CSSProperties } from "react"
import type { InboxEntry } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"

export interface QueuedTurnsProps {
  entries: InboxEntry[]
  onCancel(messageID: string): void
}

/**
 * The session's pending turns, restored from `/api/inbox` on load and kept in
 * sync by the `session.inbox.*` events. They are deliberately outside the
 * transcript: a queued turn becomes part of the conversation only when the
 * host delivers it.
 *
 * Each row's visual badge and entry text are painted by the Rune island
 * `openchat-queued-turns` (#165, #261); the host keeps the section/list/row
 * semantics, the cancel button, `title`, all i18n, an `sr-only` mirror of the
 * badge and entry text, and the explicit `--queued-turn-seat` (28 pt fine
 * pointer, 44 pt coarse pointer).
 */
export function QueuedTurns({ entries, onCancel }: QueuedTurnsProps) {
  const t = useT()
  const seat = useMediaQuery("(pointer: coarse)") ? 44 : 28
  const seatStyle = { "--queued-turn-seat": `${seat}px` } as CSSProperties
  const badgeText = t("chat.statusQueued")
  if (entries.length === 0) return null

  return (
    <section
      aria-label={t("chat.inboxLabel")}
      data-testid="queued-turns"
      className="mb-2 rounded-card border border-subtle bg-surface px-3 py-2"
    >
      <ul className="flex flex-col gap-1">
        {entries.map((entry) => {
          const text = entry.text.trim().length > 0 ? entry.text : t("chat.inboxPendingStep")
          return (
            <li key={entry.id} className="flex items-center gap-2 text-sm">
              <span className="sr-only">
                <span>{badgeText}</span> <span>{text}</span>
              </span>
              <div
                aria-hidden="true"
                className="min-w-0 flex-1"
                style={seatStyle}
                title={entry.text || undefined}
              >
                <RuneSurface
                  island="openchat-queued-turns"
                  props={{ badgeText, text, seat }}
                  className="h-[var(--queued-turn-seat)] w-full"
                />
              </div>
              <button
                type="button"
                title={t("chat.inboxCancel")}
                className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
                onClick={() => onCancel(entry.id)}
              >
                {t("chat.inboxCancel")}
              </button>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
