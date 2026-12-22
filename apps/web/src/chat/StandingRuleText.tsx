import type { PermissionRequest } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { standingRuleMessage } from "./standingRule"

/**
 * The standing-rule line for one permission request: the exact rule an
 * always answer saves, or why the host will not derive one. The chat card and
 * the approval queue render this one component so the wording never forks;
 * callers place it with the always choice, never with allow once.
 */
export function StandingRuleText({
  request,
  id,
  testId,
  fallback = false,
}: {
  request: Pick<PermissionRequest, "tool" | "resources">
  id?: string
  testId: string
  /** Show the generic note when no exact rule or specific caveat is known. */
  fallback?: boolean
}) {
  const t = useT()
  const message = standingRuleMessage(request)
  if (message === null && !fallback) return null
  return (
    <span id={id} data-testid={testId} className="block break-words text-xs text-muted">
      {message === null ? t("approvals.standingRuleNote") : t(message.key, message.values)}
    </span>
  )
}
