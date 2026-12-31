import type { PendingHandoff, PendingPermissionRequest } from "@openchat/contracts"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"

/** The owning chat of a queue row, linked back to its conversation. */
export function SessionLink({
  request,
}: {
  request: PendingPermissionRequest | PendingHandoff
}) {
  const t = useT()
  const title = request.sessionTitle || t("session.untitled")
  return (
    <Link
      to={`/c/${request.sessionID}`}
      aria-label={t("approvals.openChatFor", { title })}
      className="block min-w-0 truncate font-medium text-secondary underline-offset-2 hover:underline"
    >
      {title}
    </Link>
  )
}
