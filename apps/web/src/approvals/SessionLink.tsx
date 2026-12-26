import type { CSSProperties } from "react"
import type { PendingHandoff, PendingPermissionRequest } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { RuneSurface } from "../rune/RuneSurface"
import { useT } from "../i18n/provider"

/**
 * Exact single-line island canvas height in points: `--text-xs--line-height`
 * (`1.0625rem` = 17 pt) in `apps/web/src/styles.css`, inherited by the link
 * from the enclosing `<p class="text-xs">` in `ApprovalsPage.tsx`.
 * Mirrored by `SEAT` / `MIN_SEAT` / `MAX_SEAT` in `session_link.rs`.
 */
export const sessionLinkSeat = 17

/** The owning chat of a queue row, linked back to its conversation. */
export function SessionLink({
  request,
}: {
  request: PendingPermissionRequest | PendingHandoff
}) {
  const t = useT()
  const title = request.sessionTitle || t("session.untitled")
  const seatStyle = { "--session-link-seat": `${sessionLinkSeat}px` } as CSSProperties
  // The overlay is a span (phrasing content, valid inside the queue <p>);
  // group-hover:hidden restores the host hover underline on hover.
  return (
    <Link
      to={`/c/${request.sessionID}`}
      aria-label={t("approvals.openChatFor", { title })}
      style={seatStyle}
      className="group relative block h-[var(--session-link-seat)] min-w-0 truncate font-medium text-secondary underline-offset-2 hover:underline"
    >
      {title}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0 block group-hover:hidden">
        <RuneSurface
          island="openchat-session-link"
          props={{ text: title, seat: sessionLinkSeat }}
          className="h-[var(--session-link-seat)] w-full"
        />
      </span>
    </Link>
  )
}
