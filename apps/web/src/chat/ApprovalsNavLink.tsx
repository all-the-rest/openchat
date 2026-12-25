import { type CSSProperties } from "react"
import { NavLink, useLocation } from "react-router-dom"
import { usePendingApprovals } from "../approvals/usePendingApprovals"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Router-normalized queue check: React Router matches `/approvals/`,
 * `/approvals//` and case variants to the same route, so the suppression
 * must compare the normalized pathname (trailing slashes stripped — root
 * `/` kept intact — and lowercased), not the raw string.
 */
function isQueuePathname(pathname: string): boolean {
  const stripped = pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname
  return stripped.toLowerCase() === "/approvals"
}

/**
 * Sidebar entry of the approval queue (#73) with its pending-request badge:
 * the interim seat until the #69 agent entry exists. The shield glyph and
 * `bg-primary` count pill are drawn by the `openchat-approvals-badge` Rune
 * island (#165, #261) in an explicit square seat (`--approvals-badge-seat`:
 * 24 pt fine pointer, 44 pt coarse pointer). The host keeps `NavLink`, routing,
 * i18n, the always-mounted polite live span and the `data-testid` mirror with
 * an `sr-only` count; the visible number is `aria-hidden`, so the badge never
 * relies on colour or a bare digit.
 */
export function ApprovalsNavLink({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT()
  const { pathname } = useLocation()
  const { data } = usePendingApprovals()
  const pendingCount = data?.requests?.length ?? 0
  const partial = (data?.sessionsFailed ?? 0) > 0
  const seat = useMediaQuery("(pointer: coarse)") ? 44 : 24
  const seatStyle = { "--approvals-badge-seat": `${seat}px` } as CSSProperties
  // On the queue page its own status region announces count changes;
  // the badge span stays visual there so nothing is announced twice.
  const onQueuePage = isQueuePathname(pathname)
  return (
    <NavLink
      to="/approvals"
      data-testid="nav-approvals"
      onClick={onNavigate}
      className={({ isActive }) =>
        `flex items-center gap-2 rounded-row px-2 py-1.5 text-sm pointer-coarse:min-h-11 ${
          isActive ? "bg-selected text-base-content" : "text-secondary hover:bg-hover"
        }`
      }
    >
      <span
        aria-hidden="true"
        className="inline-flex shrink-0 items-center justify-center"
        style={seatStyle}
      >
        <RuneSurface
          island="openchat-approvals-badge"
          props={{ count: pendingCount, seat }}
          className="h-[var(--approvals-badge-seat)] w-[var(--approvals-badge-seat)]"
        />
      </span>
      {t("nav.approvals")}
      {pendingCount > 0 ? (
        <span
          data-testid="nav-approvals-badge"
          aria-hidden="true"
          className="sr-only"
        >
          {pendingCount}
        </span>
      ) : null}
      {/* Always-mounted polite live span (suppressed on /approvals, where
          the page status region owns announcements). During partial
          failures the known count is a floor, so the sentence qualifies
          it with "at least"; the visual number stays the floor count. */}
      <span
        className="sr-only"
        aria-live={onQueuePage ? undefined : "polite"}
        data-testid="nav-approvals-live"
      >
        {pendingCount > 0
          ? t(partial ? "approvals.badgeAtLeast" : "approvals.badge", { count: pendingCount })
          : ""}
      </span>
    </NavLink>
  )
}
