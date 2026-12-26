import type { CSSProperties } from "react"
import type { MemoryAuditEntry, MemoryFact } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { useT } from "../../i18n/provider"
import { RuneSurface } from "../../rune/RuneSurface"
import { statusLabel } from "./memory-labels"
import { boundRawText, effectiveStatus } from "./memory-view"

/**
 * Static sections of `/memory` (issue #74): the three distinction cards and
 * the audit trail, split out of `MemoryPage.tsx` for the file-length ratchet.
 */

// Conservative 211 pt copy column, mirrored in `memory_shared_card_copy.rs`.
// The narrowest seat is the md 768 px three-column grid: `max-w-[1100px] px-4`
// gives 736 pt, minus two `gap-3` 12 pt gaps = 712 / 3 = 237.33 pt per card,
// minus 2 pt `border-subtle` and 24 pt `p-3` = 211.33 pt (narrower than the
// 332 pt single-column phone layout). At 15 heading columns each gets 14.09 pt
// (> 10.5 pt em at 14 px `text-sm font-semibold`); at 20 body/window columns
// each gets 10.55 pt (> 10.5 pt em at 14 px `text-sm`).
const HEADING_COLUMNS = 15
const BODY_COLUMNS = 20
const WINDOW_COLUMNS = 20
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const WINDOW_LINE = 20 // --text-sm--line-height: 1.25rem
const BODY_MARGIN = 4 // mt-1
const WINDOW_MARGIN = 8 // mt-2
export const MEMORY_SHARED_CARD_COPY_MIN_SEAT = 72
export const MEMORY_SHARED_CARD_COPY_MAX_SEAT = 400

/** Exact canvas height mirrored by `host_seat` in `memory_shared_card_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function memorySharedCardCopySeat(headingText: string, bodyText: string, windowText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS)
    + BODY_MARGIN
    + BODY_LINE * lines(bodyText, BODY_COLUMNS)
    + WINDOW_MARGIN
    + WINDOW_LINE * lines(windowText, WINDOW_COLUMNS)
  return required > MEMORY_SHARED_CARD_COPY_MAX_SEAT ? null : Math.max(MEMORY_SHARED_CARD_COPY_MIN_SEAT, required)
}

export function Th({ label }: { label: string }) {
  return <th scope="col" className="px-2 py-1 text-start">{label}</th>
}

/** Audit trail: every mutation with its actor, time and reason. */
export function AuditView({ entries }: { entries: MemoryAuditEntry[] }) {
  const t = useT()
  return (
    <section data-testid="memory-audit" className="mt-8">
      <h2 className="text-sm font-semibold text-secondary">{t("memory.auditHeading")}</h2>
      {entries.length === 0 ? (
        <p className="mt-2 text-sm text-muted">{t("memory.audit.empty")}</p>
      ) : (
        <div
          role="region"
          tabIndex={0}
          aria-label={t("memory.auditHeading")}
          className="mt-2 overflow-x-auto"
        >
          <table className="w-full border-collapse text-start text-sm">
            <caption className="sr-only">{t("memory.auditHeading")}</caption>
            <thead>
              <tr className="border-b border-subtle text-start text-xs uppercase text-muted">
                <Th label={t("memory.audit.time")} />
                <Th label={t("memory.audit.actor")} />
                <Th label={t("memory.audit.action")} />
                <Th label={t("memory.audit.fact")} />
                <Th label={t("memory.audit.reason")} />
              </tr>
            </thead>
            <tbody>
              {entries.map((entry, index) => (
                <tr key={`${entry.at}-${index}`} className="border-b border-subtle">
                  <td className="px-2 py-1 text-xs text-muted">{entry.at}</td>
                  <td className="px-2 py-1">{boundRawText(entry.actor)}</td>
                  <td className="px-2 py-1">{entry.action}</td>
                  <td className="break-words px-2 py-1 font-mono text-xs">{entry.ids.join(", ")}</td>
                  <td className="px-2 py-1">{entry.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}

export function MemoryDistinctionCards() {
  const t = useT()
  const headingText = t("memory.shared.heading")
  const bodyText = t("memory.shared.body")
  const windowText = t("memory.shared.window")
  const seat = memorySharedCardCopySeat(headingText, bodyText, windowText)
  const seatStyle = seat === null ? undefined : { "--memory-shared-card-copy-seat": `${seat}px` } as CSSProperties

  return (
      <div className="mt-4 grid gap-3 md:grid-cols-3">
        <section
          data-testid="memory-shared-card"
          aria-label={headingText}
          style={seatStyle}
          className={`rounded-row border border-subtle p-3${seat === null ? "" : " relative min-h-[calc(var(--memory-shared-card-copy-seat)+26px)]"}`}
        >
          <h2 className="text-sm font-semibold text-secondary break-words">{headingText}</h2>
          <p className="mt-1 text-sm text-muted break-words">{bodyText}</p>
          <p className="mt-2 text-sm text-muted break-words">{windowText}</p>
          {/* The overlay is inset by the host `p-3` (12 px) inside the 1 px
              `rounded-row border-subtle`, so `seat` covers the three copy lines
              alone and the host border stays sole; it never reaches the gap-3
              gutter or the sibling cards. */}
          {seat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-[12px] top-[12px] h-[var(--memory-shared-card-copy-seat)]"
            >
              <RuneSurface
                island="openchat-memory-shared-card-copy"
                props={{ headingText, bodyText, windowText, seat }}
                className="h-full w-full"
              />
            </div>
          )}
        </section>
        <section
          data-testid="memory-own-notes-card"
          aria-label={t("memory.ownNotes.heading")}
          className="rounded-row border border-subtle p-3"
        >
          <h2 className="text-sm font-semibold text-secondary">{t("memory.ownNotes.heading")}</h2>
          <p className="mt-1 text-sm text-muted">{t("memory.ownNotes.body")}</p>
          <p className="mt-2 text-sm text-muted">{t("memory.ownNotes.deleteAgent")}</p>
        </section>
        <section
          data-testid="memory-context-card"
          aria-label={t("memory.context.heading")}
          className="rounded-row border border-subtle p-3"
        >
          <h2 className="text-sm font-semibold text-secondary">{t("memory.context.heading")}</h2>
          <p className="mt-1 text-sm text-muted">{t("memory.context.body")}</p>
          <Link
            to="/search?scope=all"
            data-testid="memory-context-search"
            className="mt-2 inline-block text-sm underline"
          >
            {t("memory.context.searchLink")}
          </Link>
        </section>
      </div>
  )
}

/**
 * The always-on agent's own notes (#101). Only rendered when own-scoped rows
 * are loaded; legacy rows with no scope are unknown and never guessed into it.
 */
export function OwnNotesSection({ facts, nowMs }: { facts: MemoryFact[]; nowMs: number }) {
  const t = useT()
  return (
    <section data-testid="memory-own-notes" className="mt-8">
      <h2 className="text-sm font-semibold text-secondary">{t("memory.ownNotes.heading")}</h2>
      <p className="mt-1 text-sm text-muted">{t("memory.ownNotes.body")}</p>
      <div role="region" tabIndex={0} aria-label={t("memory.ownNotes.heading")} className="mt-2 overflow-x-auto">
        <table className="w-full border-collapse text-start text-sm">
          <caption className="sr-only">{t("memory.ownNotes.heading")}</caption>
          <thead>
            <tr className="border-b border-subtle text-xs uppercase text-muted">
              <Th label={t("memory.col.id")} />
              <Th label={t("memory.col.topic")} />
              <Th label={t("memory.col.text")} />
              <Th label={t("memory.col.status")} />
            </tr>
          </thead>
          <tbody>
            {facts.map((fact) => (
              <tr key={fact.id} className="border-b border-subtle">
                <td className="break-words px-2 py-1 font-mono text-xs">{fact.id}</td>
                <td className="px-2 py-1">{fact.topic}</td>
                <td className="max-w-md px-2 py-1">{boundRawText(fact.text, 120)}</td>
                <td className="px-2 py-1">{statusLabel(t, effectiveStatus(fact, nowMs))}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  )
}
