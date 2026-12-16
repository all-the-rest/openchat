import { NavLink, useLocation } from "react-router-dom"
import { usePendingApprovals } from "../approvals/usePendingApprovals"
import { ShieldIcon } from "../components/icons"
import { useT } from "../i18n/provider"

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
 * the interim seat until the #69 agent entry exists. The visible number is
 * `aria-hidden`; the screen-reader text carries the full localised count
 * sentence, so the badge never relies on colour or a bare digit.
 */
export function ApprovalsNavLink({ onNavigate }: { onNavigate?: () => void }) {
  const t = useT()
  const { pathname } = useLocation()
  const { data } = usePendingApprovals()
  const pendingCount = data?.requests?.length ?? 0
  const partial = (data?.sessionsFailed ?? 0) > 0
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
      <ShieldIcon className="size-4" />
      {t("nav.approvals")}
      {pendingCount > 0 ? (
        <span
          data-testid="nav-approvals-badge"
          className="ms-auto inline-flex min-w-5 items-center justify-center rounded-full bg-primary px-1 text-xs font-semibold text-primary-content"
        >
          <span aria-hidden="true">{pendingCount}</span>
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
