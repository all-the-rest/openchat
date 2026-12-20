import { useT } from "../i18n/provider"
import {
  COMPANION_STATUS_DOT,
  COMPANION_STATUS_KEY,
  type CompanionStatus,
} from "./companion-status"

/**
 * The helper line under a Companion's name: one status dot plus the localised
 * state. An unknown state renders nothing - never a guessed "active".
 */
export function CompanionStatusLine({ status }: { status?: CompanionStatus }) {
  const t = useT()
  if (!status) return null
  return (
    <span
      data-testid="companion-status"
      data-status={status}
      className="flex min-w-0 items-center gap-1 text-xs text-muted"
    >
      <span
        aria-hidden="true"
        className={`size-2 shrink-0 rounded-full ${COMPANION_STATUS_DOT[status]}`}
      />
      <span className="truncate">{t(COMPANION_STATUS_KEY[status])}</span>
    </span>
  )
}
