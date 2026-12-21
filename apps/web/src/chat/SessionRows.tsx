import { NavLink } from "react-router-dom"
import type { SessionInfo } from "@openchat/contracts"
import { ChevronDownIcon } from "../components/icons"
import { useI18n, useT } from "../i18n/provider"
import { relativeTime } from "../lib/format"
import type { SessionGroup } from "./session-groups"

// One line per row (#209): the title truncates, the trailing slot keeps the
// time (or the child's origin) muted and never wraps. 35px is the compact
// `sidebar-row` density; coarse pointers keep the 44px touch target.
const linkClass = ({ isActive }: { isActive: boolean }) =>
  `flex min-h-[35px] min-w-0 flex-1 items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
    isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
  }`

/** One top-level sidebar row plus its expandable subagent children. */
export function SessionGroupRow({
  group,
  expanded,
  onToggle,
  onNavigate,
}: {
  group: SessionGroup
  expanded: boolean
  onToggle: (sessionID: string) => void
  onNavigate?: () => void
}) {
  const t = useT()
  const { locale } = useI18n()
  const { session, children, orphan } = group
  const listID = `session-children-${session.id}`
  const title = session.title || t("session.untitled")

  return (
    <li data-testid="session-group">
      <div className="flex items-stretch gap-0.5">
        <NavLink
          to={`/c/${session.id}`}
          data-testid="session-item"
          data-session-id={session.id}
          onClick={() => onNavigate?.()}
          className={linkClass}
        >
          <span className="flex min-w-0 flex-1 items-center gap-1.5">
            {orphan ? (
              <span data-testid="session-orphan-badge" className="badge badge-ghost badge-xs shrink-0">
                {t("session.agentBadge")}
              </span>
            ) : null}
            <span className="truncate">{title}</span>
          </span>
          <span className="shrink-0 text-xs text-muted tabular-nums">
            {relativeTime(session.updated, locale)}
          </span>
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
      </div>
      {children.length > 0 ? (
        <ul
          id={listID}
          aria-label={t("session.childrenLabel")}
          data-testid="session-children"
          hidden={!expanded}
          className={expanded ? "mt-0.5 flex flex-col gap-0.5 ps-4" : undefined}
        >
          {children.map((child) => (
            <li key={child.id}>
              <NavLink
                to={`/c/${child.id}`}
                data-testid="session-child"
                data-session-id={child.id}
                onClick={() => onNavigate?.()}
                className={linkClass}
              >
                <span className="flex min-w-0 flex-1 items-center gap-1.5">
                  <span className="badge badge-soft badge-xs shrink-0">
                    {t("session.agentBadge")}
                  </span>
                  <span className="truncate">{child.title || t("session.untitled")}</span>
                </span>
                <span className="min-w-0 max-w-[50%] truncate text-xs text-muted">
                  {`${t("session.childOf", { title })} · ${relativeTime(child.updated, locale)}`}
                </span>
              </NavLink>
            </li>
          ))}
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
  const title = session.title || t("session.untitled")

  return (
    <li data-testid="session-search-row" className="flex items-stretch gap-0.5">
      <NavLink
        to={`/c/${session.id}`}
        data-testid="session-item"
        data-session-id={session.id}
        onClick={() => onNavigate?.()}
        className={linkClass}
      >
        <span className="flex min-w-0 flex-1 items-center gap-1.5">
          <span className="truncate">{title}</span>
          {session.archived ? (
            <span data-testid="session-archived-badge" className="badge badge-ghost badge-xs shrink-0">
              {t("session.archivedBadge")}
            </span>
          ) : null}
        </span>
        <span className="shrink-0 text-xs text-muted tabular-nums">
          {relativeTime(session.updated, locale)}
        </span>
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
