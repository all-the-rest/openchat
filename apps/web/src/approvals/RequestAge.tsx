import type { PendingPermissionRequest } from "@openchat/contracts"
import type { Locale, MessageKey, MessageVars } from "../i18n"
import { relativeTime } from "../lib/format"

type Translate = (key: MessageKey, vars?: MessageVars) => string

/**
 * Plain-text age/expiry for one request (#110). Shown only where the host
 * reported a timestamp; nothing is inferred, defaulted or invented. Kept in
 * its own component so the queue page stays within the file-length ceiling.
 */
export function RequestAge({
  request,
  locale,
  t,
}: {
  request: PendingPermissionRequest
  locale: Locale
  t: Translate
}) {
  const parts: string[] = []
  if (typeof request.createdAt === "number") {
    parts.push(t("approvals.requestAge", { age: relativeTime(request.createdAt, locale) }))
  }
  if (typeof request.expiresAt === "number") {
    parts.push(
      request.expiresAt <= Date.now()
        ? t("approvals.requestExpired")
        : t("approvals.requestExpires", { left: relativeTime(request.expiresAt, locale) }),
    )
  }
  if (parts.length === 0) return null
  return <p className="mt-1 text-xs text-muted" data-testid="approval-request-age">{parts.join(" · ")}</p>
}
