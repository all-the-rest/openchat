import { useState, type CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"
import {
  readPinnedCollapsed,
  readRecentCollapsed,
  writePinnedCollapsed,
  writeRecentCollapsed,
  type SessionGroup,
} from "./session-groups"
import { SessionGroupRow, type SessionRowActionProps } from "./SessionRows"

export interface SessionHistoryProps extends SessionRowActionProps {
  pinnedGroups: readonly SessionGroup[]
  mainGroups: readonly SessionGroup[]
  expanded: ReadonlySet<string>
  onToggleGroup: (sessionID: string) => void
  onNavigate?: () => void
}

const HEADING_BUTTON =
  "flex w-full items-center gap-1 px-2 pb-1 text-start text-sm font-medium text-muted hover:text-base-content pointer-coarse:min-h-11"

/**
 * Visual heading label and chevron as a Rune island (#165, #261). The host
 * keeps the button, `aria-label`, `aria-expanded`, `aria-controls`, section
 * ids and coarse seat; the island is a11y-hidden so the host's `aria-label`
 * remains the sole accessible name before wasm loads and in the a11y mirror.
 */
function HistoryHeadingLabel({
  label,
  collapsed,
  seat,
}: {
  label: string
  collapsed: boolean
  seat: number
}) {
  const seatStyle = { "--history-heading-seat": `${seat}px` } as CSSProperties
  return (
    <span className="flex min-w-0 flex-1 items-center" aria-hidden="true" style={seatStyle}>
      <RuneSurface
        island="openchat-history-section-toggle"
        props={{ label, collapsed, seat }}
        className="h-[var(--history-heading-seat)] w-full"
      />
    </span>
  )
}

/**
 * Sidebar history sections (#208): Pinned and Recent are both collapsible and
 * both remember their state per browser. Rows carry their own action menu;
 * the headings keep the section-level toggle only.
 */
export function SessionHistory({
  pinnedGroups,
  mainGroups,
  expanded,
  onToggleGroup,
  onNavigate,
  onRename,
  onSetPinned,
  onArchive,
  onDelete,
  onAnnounce,
}: SessionHistoryProps) {
  const t = useT()
  const seat = useMediaQuery("(pointer: coarse)") ? 44 : 35
  const [pinnedCollapsed, setPinnedCollapsed] = useState(() => readPinnedCollapsed())
  const [recentCollapsed, setRecentCollapsed] = useState(() => readRecentCollapsed())

  const togglePinned = () =>
    setPinnedCollapsed((current) => {
      const next = !current
      writePinnedCollapsed(next)
      return next
    })

  const toggleRecent = () =>
    setRecentCollapsed((current) => {
      const next = !current
      writeRecentCollapsed(next)
      return next
    })

  const row = (group: SessionGroup) => (
    <SessionGroupRow
      key={group.session.id}
      group={group}
      expanded={expanded.has(group.session.id)}
      onToggle={onToggleGroup}
      onNavigate={onNavigate}
      onRename={onRename}
      onSetPinned={onSetPinned}
      onArchive={onArchive}
      onDelete={onDelete}
      onAnnounce={onAnnounce}
    />
  )

  const pinnedLabel = t("session.pinned")
  const recentLabel = t("session.recent")

  return (
    <>
      {pinnedGroups.length > 0 ? (
        <section aria-labelledby="sidebar-pinned-heading" className="pb-2">
          <h2 id="sidebar-pinned-heading">
            <button
              type="button"
              data-testid="sidebar-pinned-toggle"
              aria-label={pinnedLabel}
              aria-expanded={!pinnedCollapsed}
              aria-controls="sidebar-pinned-list"
              onClick={togglePinned}
              className={HEADING_BUTTON}
            >
              <HistoryHeadingLabel label={pinnedLabel} collapsed={pinnedCollapsed} seat={seat} />
            </button>
          </h2>
          <ul
            id="sidebar-pinned-list"
            data-testid="sidebar-pinned-list"
            aria-label={pinnedLabel}
            hidden={pinnedCollapsed}
            className="flex flex-col gap-0.5"
          >
            {pinnedGroups.map(row)}
          </ul>
        </section>
      ) : null}
      {mainGroups.length > 0 ? (
        <section aria-labelledby="sidebar-recent-heading" className="pb-2">
          <h2 id="sidebar-recent-heading">
            <button
              type="button"
              data-testid="sidebar-recent-toggle"
              aria-label={recentLabel}
              aria-expanded={!recentCollapsed}
              aria-controls="sidebar-recent-list"
              onClick={toggleRecent}
              className={HEADING_BUTTON}
            >
              <HistoryHeadingLabel label={recentLabel} collapsed={recentCollapsed} seat={seat} />
            </button>
          </h2>
          <ul
            id="sidebar-recent-list"
            data-testid="sidebar-recent-list"
            aria-label={t("session.listLabel")}
            hidden={recentCollapsed}
            className="flex flex-col gap-0.5"
          >
            {mainGroups.map(row)}
          </ul>
        </section>
      ) : null}
    </>
  )
}
