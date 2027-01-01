import { useLayoutEffect, useState } from "react"
import { ChevronDownIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import {
  readPinnedCollapsed,
  readRecentCollapsed,
  writePinnedCollapsed,
  writeRecentCollapsed,
  type SessionGroup,
} from "./session-groups"
import { SessionGroupRow, type SessionRowActionProps } from "./SessionRows"
import { focusRowNow, mayRestorePinFocus } from "./rowMenuFocus"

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
  onAnnounce, attentionRows, attentionPending, onToggleAttention, onReopen,
}: SessionHistoryProps) {
  const t = useT()
  const [pinnedCollapsed, setPinnedCollapsed] = useState(() => readPinnedCollapsed())
  const [recentCollapsed, setRecentCollapsed] = useState(() => readRecentCollapsed())
  const [pinFocus, setPinFocus] = useState<{ id: string; pinned: boolean; neighbour: HTMLElement | null } | null>(null)

  // A network mutation can resolve before React commits the moving row. The
  // parent survives that move, so wait for the requested pin state here.
  useLayoutEffect(() => {
    if (!pinFocus) return
    if (!mayRestorePinFocus(pinFocus.id)) {
      setPinFocus(null)
      return
    }
    const group = [...pinnedGroups, ...mainGroups].find((candidate) =>
      candidate.session.id === pinFocus.id || candidate.children.some((child) => child.id === pinFocus.id),
    )
    const row = group?.session.id === pinFocus.id
      ? group.session
      : group?.children.find((child) => child.id === pinFocus.id)
    if (row && row.pinned !== pinFocus.pinned) {
      // Cancel even if the user's new control later unmounts and focus is
      // back on body by the time the flag update commits.
      const cancel = () => {
        if (!mayRestorePinFocus(pinFocus.id)) setPinFocus((current) => current === pinFocus ? null : current)
      }
      document.addEventListener("focusin", cancel)
      return () => document.removeEventListener("focusin", cancel)
    }
    focusRowNow(pinFocus.id, pinFocus.neighbour)
    setPinFocus(null)
  }, [pinFocus, pinnedGroups, mainGroups])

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
      onNavigate={onNavigate} onReopen={onReopen}
      onRename={onRename}
      onSetPinned={onSetPinned}
      onRestorePinFocus={(id, pinned, neighbour) => {
        if (mayRestorePinFocus(id)) setPinFocus({ id, pinned, neighbour })
      }}
      onArchive={onArchive}
      onDelete={onDelete}
      onAnnounce={onAnnounce}
      attentionRows={attentionRows} attentionPending={attentionPending} onToggleAttention={onToggleAttention}
    />
  )

  return (
    <>
      {pinnedGroups.length > 0 ? (
        <section aria-labelledby="sidebar-pinned-heading" className="pb-2">
          <h2 id="sidebar-pinned-heading">
            <button
              type="button"
              data-testid="sidebar-pinned-toggle"
              aria-expanded={!pinnedCollapsed}
              aria-controls="sidebar-pinned-list"
              onClick={togglePinned}
              className={HEADING_BUTTON}
            >
              <ChevronDownIcon
                className={`size-3.5 transition-transform ${pinnedCollapsed ? "-rotate-90" : ""}`}
              />
              {t("session.pinned")}
            </button>
          </h2>
          <ul
            id="sidebar-pinned-list"
            data-testid="sidebar-pinned-list"
            aria-label={t("session.pinned")}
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
              aria-expanded={!recentCollapsed}
              aria-controls="sidebar-recent-list"
              onClick={toggleRecent}
              className={HEADING_BUTTON}
            >
              <ChevronDownIcon
                className={`size-3.5 transition-transform ${recentCollapsed ? "-rotate-90" : ""}`}
              />
              {t("session.recent")}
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
