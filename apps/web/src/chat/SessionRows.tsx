import type { CSSProperties } from "react"
import { NavLink } from "react-router-dom"
import type { SessionInfo } from "@openchat/contracts"
import { ChevronDownIcon } from "../components/icons"
import { useI18n, useT } from "../i18n/provider"
import { relativeTime } from "../lib/format"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"
import type { SessionGroup } from "./session-groups"
import { SessionRowMenu } from "./SessionRowMenu"

// One line per row (#209): the island truncates the title and caps/ellipsizes
// the trailing meta at half the row. 35px is the compact `sidebar-row` density;
// coarse pointers keep the 44px touch target. Only the active route takes the
// selected background; focus is its own ring and an open row menu only tints
// its trigger (#208). The island owns the row's background and text colours.
const linkClass =
  "flex min-h-[35px] min-w-0 flex-1 items-center rounded-row focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11"

// Search hits are one line too (#209): the island paints the background,
// title, archived badge and trailing time. The host keeps the focus ring,
// `focus-visible:bg-hover` tint (visible before wasm mounts) and coarse floor.
const searchLinkClass =
  "flex min-h-[35px] min-w-0 flex-1 items-center rounded-row focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-focus-ring pointer-coarse:min-h-11 focus-visible:bg-hover"

/**
 * Read-only row content as a Rune island (#165, #261). The seat CSS variable
 * keeps the host CSS and the island's strict `seat` prop on the same integer;
 * all strings and booleans come from React, including i18n and relative time.
 */
function SessionRowLabel({
  title,
  timeText,
  orphanBadgeText,
  selected,
}: {
  title: string
  timeText: string
  orphanBadgeText: string | null
  selected: boolean
}) {
  const seat = useMediaQuery("(pointer: coarse)") ? 44 : 35
  const seatStyle = { "--session-row-seat": `${seat}px` } as CSSProperties
  return (
    <div className="min-w-0 flex-1" aria-hidden="true" style={seatStyle}>
      <RuneSurface
        island="openchat-session-row-label"
        props={{ title, timeText, orphanBadgeText, selected, seat }}
        className="h-[var(--session-row-seat)] w-full"
      />
    </div>
  )
}

/** Mutations a row menu runs; ids stay bound by the row that renders it. */
export interface SessionRowActionProps {
  onRename?: (sessionID: string, title: string) => Promise<boolean>
  onSetPinned?: (sessionID: string, pinned: boolean) => Promise<boolean>
  onArchive?: (sessionID: string) => Promise<boolean>
  onDelete?: (sessionID: string) => Promise<boolean>
  /** Sidebar live region; the row itself may unmount on success. */
  onAnnounce?: (message: string) => void
}

/** One top-level sidebar row plus its expandable subagent children. */
export function SessionGroupRow({
  group,
  expanded,
  onToggle,
  onNavigate,
  onRename,
  onSetPinned,
  onArchive,
  onDelete,
  onAnnounce,
}: {
  group: SessionGroup
  expanded: boolean
  onToggle: (sessionID: string) => void
  onNavigate?: () => void
} & SessionRowActionProps) {
  const t = useT()
  const { locale } = useI18n()
  const { session, children, orphan } = group
  const listID = `session-children-${session.id}`
  const title = session.title || t("session.untitled")
  const orphanBadgeText = orphan ? t("session.agentBadge") : null
  const timeText = relativeTime(session.updated, locale)
  // The island's mirror carries the same words; this keeps the link named
  // before wasm mounts and when the runtime is unavailable.
  const rowLabel = [orphanBadgeText, title, timeText].filter(Boolean).join(" ")

  const menu = (target: SessionInfo) => (
    <SessionRowMenu
      session={target}
      onAnnounce={onAnnounce}
      actions={{
        rename: onRename ? (next) => onRename(target.id, next) : undefined,
        setPinned: onSetPinned ? (next) => onSetPinned(target.id, next) : undefined,
        archive: onArchive ? () => onArchive(target.id) : undefined,
        delete: onDelete ? () => onDelete(target.id) : undefined,
      }}
    />
  )

  return (
    <li data-testid="session-group">
      <div className="group flex items-stretch gap-0.5">
        <NavLink
          to={`/c/${session.id}`}
          data-testid="session-item"
          data-session-id={session.id}
          aria-label={rowLabel}
          onClick={() => onNavigate?.()}
          className={linkClass}
        >
          {({ isActive }) => (
            <SessionRowLabel
              title={title}
              timeText={timeText}
              orphanBadgeText={orphanBadgeText}
              selected={isActive}
            />
          )}
        </NavLink>
        {children.length > 0 ? (
          <button
            type="button"
            data-testid="session-children-toggle"
            data-session-id={session.id}
            aria-expanded={expanded}
            aria-controls={listID}
            aria-label={t("session.toggleChildren", { count: children.length })}
            title={t("session.toggleChildren", { count: children.length })}
            onClick={() => onToggle(session.id)}
            className="btn btn-ghost btn-xs my-0.5 shrink-0 gap-0.5 px-1.5 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
          >
            <span aria-hidden="true" className="text-xs tabular-nums">
              {children.length}
            </span>
            <ChevronDownIcon
              className={`size-3.5 transition-transform ${expanded ? "rotate-180" : ""}`}
            />
          </button>
        ) : null}
        {menu(session)}
      </div>
      {children.length > 0 ? (
        <ul
          id={listID}
          aria-label={t("session.childrenLabel")}
          data-testid="session-children"
          hidden={!expanded}
          className={expanded ? "mt-0.5 flex flex-col gap-0.5 ps-4" : undefined}
        >
          {children.map((child) => {
            const childTitle = child.title || t("session.untitled")
            const childBadgeText = t("session.agentBadge")
            const childTimeText = `${t("session.childOf", { title })} · ${relativeTime(child.updated, locale)}`
            return (
              <li key={child.id}>
                <div className="group flex items-stretch gap-0.5">
                  <NavLink
                    to={`/c/${child.id}`}
                    data-testid="session-child"
                    data-session-id={child.id}
                    aria-label={[childBadgeText, childTitle, childTimeText].filter(Boolean).join(" ")}
                    onClick={() => onNavigate?.()}
                    className={linkClass}
                  >
                    {({ isActive }) => (
                      <SessionRowLabel
                        title={childTitle}
                        timeText={childTimeText}
                        orphanBadgeText={childBadgeText}
                        selected={isActive}
                      />
                    )}
                  </NavLink>
                  {menu(child)}
                </div>
              </li>
            )
          })}
        </ul>
      ) : null}
    </li>
  )
}

/**
 * One flat sidebar-search hit (MV-04): archived matches stay findable here
 * with their marker and an unarchive action; unarchived hits are plain links.
 */
export function SessionSearchRow({
  session,
  onNavigate,
  onUnarchive,
  unarchiving,
}: {
  session: SessionInfo
  onNavigate?: () => void
  onUnarchive?: (sessionID: string) => void
  unarchiving: boolean
}) {
  const t = useT()
  const { locale } = useI18n()
  const seat = useMediaQuery("(pointer: coarse)") ? 44 : 35
  const seatStyle = { "--search-row-seat": `${seat}px` } as CSSProperties
  const title = session.title || t("session.untitled")
  const archivedBadgeText = session.archived ? t("session.archivedBadge") : null
  const timeText = relativeTime(session.updated, locale)
  // The island mirror carries the same words; the host aria-label keeps the
  // link named before wasm mounts and when the runtime is unavailable.
  const rowLabel = [title, archivedBadgeText, timeText].filter(Boolean).join(" ")

  return (
    <li className="flex items-stretch gap-0.5">
      <NavLink
        to={`/c/${session.id}`}
        data-testid="session-search-row"
        data-session-id={session.id}
        aria-label={rowLabel}
        onClick={() => onNavigate?.()}
        className={searchLinkClass}
      >
        {({ isActive }) => (
          <div className="min-w-0 flex-1" aria-hidden="true" style={seatStyle}>
            <RuneSurface
              island="openchat-session-search-row"
              props={{ title, timeText, archivedBadgeText, selected: isActive, seat }}
              className="h-[var(--search-row-seat)] w-full"
            />
          </div>
        )}
      </NavLink>
      {session.archived && onUnarchive ? (
        <button
          type="button"
          data-testid="session-unarchive"
          data-session-id={session.id}
          aria-label={t("session.unarchiveTitle", { title })}
          disabled={unarchiving}
          onClick={() => onUnarchive(session.id)}
          className="btn btn-ghost btn-xs my-0.5 shrink-0 pointer-coarse:min-h-11"
        >
          {t("session.unarchive")}
        </button>
      ) : null}
    </li>
  )
}
