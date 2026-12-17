import type {
  PendingHandoff,
  PendingPermissionRequest,
  PermissionDecision,
} from "@openchat/contracts"
import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { ApiError } from "../api/transport"
import { useI18n, useT } from "../i18n/provider"
import { standingRuleCaveat } from "../chat/standingRule"
import { RequestAge } from "./RequestAge"
import { usePendingApprovals } from "./usePendingApprovals"

/** Bounded plain-text rendering of a handoff detail (host-sanitized already). */
function detailText(detail: unknown): string {
  const text =
    typeof detail === "string" ? detail : detail === null ? "" : JSON.stringify(detail)
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}

/** Seconds to show for a 429 decision failure, with the neutral fallback. */
function retrySeconds(error: unknown): number | undefined {
  return error instanceof ApiError && error.status === 429
    ? (error.retryAfter ?? 60)
    : undefined
}

function SessionLink({ request }: { request: PendingPermissionRequest | PendingHandoff }) {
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

interface SettledInfo {
  ok: boolean
  decision?: PermissionDecision
  request: PendingPermissionRequest | PendingHandoff
  button: HTMLButtonElement | null
}

/**
 * One waiting request: the backend's own tool/action/resources text as plain
 * text (a draft request is never reworded as a send approval), the owning
 * chat, and the same three decisions as the chat permission card — each
 * labelled with its tool+session context. Focus parks on the page status
 * region while the decision runs and lands on the next row (or the
 * heading) once this row is gone; a failed decision returns focus to the
 * pressed button. Deny executes nothing.
 */
function RequestRow({
  request,
  onStart,
  onSettled,
}: {
  request: PendingPermissionRequest
  onStart(): void
  onSettled(info: SettledInfo): Promise<void>
}) {
  const { locale, t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [retryAfter, setRetryAfter] = useState<number | undefined>(undefined)
  const [failed, setFailed] = useState(false)
  const caveat = standingRuleCaveat(request)
  const context = { tool: request.tool, session: request.sessionTitle || t("session.untitled") }

  const decide = async (
    decision: PermissionDecision,
    button: HTMLButtonElement | null,
  ) => {
    if (busy) return
    onStart()
    setBusy(true)
    setFailed(false)
    setRetryAfter(undefined)
    let ok = true
    try {
      await api.replyPermission(request.sessionID, request.id, decision)
    } catch (error) {
      ok = false
      setRetryAfter(retrySeconds(error))
      setFailed(true)
    }
    await onSettled({ ok, decision, request, button })
    setBusy(false)
    if (!ok && button !== null) {
      requestAnimationFrame(() => {
        if (button.isConnected) button.focus()
      })
    }
  }

  return (
    <li
      data-testid="approval-request"
      className="rounded-card border border-subtle bg-surface p-3 text-sm"
    >
      <p className="font-semibold">{t("chat.permissionTitle")}</p>
      <p className="mt-1 break-words">{t("chat.permissionTool", { tool: request.tool })}</p>
      <p className="mt-1 break-words">{request.action}</p>
      {request.resources.length > 0 ? (
        <p className="mt-1 break-words text-xs text-muted">
          {t("chat.permissionResources", { resources: request.resources.join(", ") })}
        </p>
      ) : null}
      <p className="mt-1 text-xs text-muted"><SessionLink request={request} /></p>
      <RequestAge request={request} locale={locale} t={t} />
      {caveat !== null ? (
        <p className="mt-1 text-xs text-muted" data-testid="approval-standing-caveat">
          {t(caveat === "code" ? "approvals.standingRuleCode" : "approvals.standingRuleResource")}
        </p>
      ) : null}
      <div className="mt-2 flex flex-wrap gap-2">
        <button
          type="button"
          data-testid="approval-allow-once"
          aria-label={t("approvals.allowOnceFor", context)}
          disabled={busy}
          onClick={(event) => void decide("once", event.currentTarget)}
          className="btn btn-primary btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.permissionAllowOnce")}
        </button>
        <button
          type="button"
          data-testid="approval-allow-always"
          aria-label={t("approvals.allowAlwaysFor", context)}
          disabled={busy}
          onClick={(event) => void decide("always", event.currentTarget)}
          className="btn btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.permissionAllowAlways")}
        </button>
        <button
          type="button"
          data-testid="approval-deny"
          aria-label={t("approvals.denyFor", context)}
          disabled={busy}
          onClick={(event) => void decide("deny", event.currentTarget)}
          className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.permissionDeny")}
        </button>
      </div>
      {failed ? (
        <p role="alert" className="mt-2 text-xs text-error">
          {retryAfter !== undefined
            ? t("api.tooManySeconds", { seconds: retryAfter })
            : t("approvals.decisionFailed")}
        </p>
      ) : null}
    </li>
  )
}

/** One handoff: the tool was not executed; the owner marks it handled. */
function HandoffRow({
  handoff,
  onStart,
  onSettled,
}: {
  handoff: PendingHandoff
  onStart(): void
  onSettled(info: SettledInfo): Promise<void>
}) {
  const t = useT()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)
  const [retryAfter, setRetryAfter] = useState<number | undefined>(undefined)
  const context = { tool: handoff.tool, session: handoff.sessionTitle || t("session.untitled") }

  const mark = async (button: HTMLButtonElement | null) => {
    if (busy) return
    onStart()
    setBusy(true)
    setFailed(false)
    setRetryAfter(undefined)
    let ok = true
    try {
      await api.markHandoffHandled(handoff.sessionID, handoff.id)
    } catch (error) {
      ok = false
      setRetryAfter(retrySeconds(error))
      setFailed(true)
    }
    await onSettled({ ok, request: handoff, button })
    setBusy(false)
    if (!ok && button !== null) {
      requestAnimationFrame(() => {
        if (button.isConnected) button.focus()
      })
    }
  }

  const detail = detailText(handoff.detail)
  return (
    <li
      data-testid="approval-handoff"
      className="rounded-card border border-subtle bg-surface p-3 text-sm"
    >
      <p className="font-semibold">{t("chat.permissionTool", { tool: handoff.tool })}</p>
      {detail.length > 0 ? <p className="mt-1 break-words">{detail}</p> : null}
      <p className="mt-1 text-xs text-muted">
        <SessionLink request={handoff} />
      </p>
      <div className="mt-2">
        <button
          type="button"
          data-testid="handoff-mark-handled"
          aria-label={t("approvals.markHandledFor", context)}
          disabled={busy}
          onClick={(event) => void mark(event.currentTarget)}
          className="btn btn-primary btn-xs pointer-coarse:min-h-11"
        >
          {t("approvals.markHandled")}
        </button>
      </div>
      {failed ? (
        <p role="alert" className="mt-2 text-xs text-error">
          {retryAfter !== undefined ? t("api.tooManySeconds", { seconds: retryAfter }) : t("approvals.handoffFailed")}
        </p>
      ) : null}
    </li>
  )
}

/**
 * Cross-session approval queue (#73): everything waiting for the owner
 * outside its originating chat, observed through the shared polling store
 * (one 30 s aggregation for badge + page). An always-mounted polite status
 * region announces queue changes and decision outcomes; focus parks there
 * while a decision runs and returns to the next row or the heading after.
 */
export function ApprovalsPage() {
  const t = useT()
  const { data, loading, failed, reload } = usePendingApprovals()
  const [announcement, setAnnouncement] = useState("")
  const statusRef = useRef<HTMLParagraphElement>(null)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const previousCount = useRef<number | null>(null)

  const parkFocus = () => {
    statusRef.current?.focus()
  }

  // Announce poll-driven count changes (decisions announce themselves).
  useEffect(() => {
    if (data === null) return
    const count = data.requests.length
    if (previousCount.current !== null && previousCount.current !== count) {
      setAnnouncement(t(data.sessionsFailed > 0 ? "approvals.badgeAtLeast" : "approvals.badge", { count }))
    }
    previousCount.current = count
  }, [data, t])

  /** Re-reads the queue, announces the outcome, and settles focus. */
  const settled = async (info: SettledInfo): Promise<void> => {
    await reload()
    const session = info.request.sessionTitle || t("session.untitled")
    const vars = { tool: info.request.tool, session }
    if (info.ok) {
      const text =
        "action" in info.request
          ? t(
              info.decision === "deny"
                ? "approvals.announcedDenied"
                : info.decision === "always"
                  ? "approvals.announcedAllowedAlways"
                  : "approvals.announcedAllowedOnce",
              vars,
            )
          : t("approvals.announcedHandled", vars)
      requestAnimationFrame(() => {
        // After the count-change effect settles, so the specific outcome
        // announcement is the one screen readers hear last.
        setAnnouncement(text)
        const next = document.querySelector<HTMLElement>(
          '[data-testid="approval-request"] [data-testid="approval-allow-once"], ' +
            '[data-testid="approval-handoff"] [data-testid="handoff-mark-handled"]',
        )
        if (next !== null) next.focus()
        else headingRef.current?.focus()
      })
    }
    // Failure: the row alert carries the reason; the polite status stays silent.
  }

  const partialFailed = (data?.sessionsFailed ?? 0) > 0

  return (
    <div className="mx-auto w-full max-w-[768px] px-4 py-6">
      <p
        ref={statusRef}
        tabIndex={-1}
        role="status"
        data-testid="approvals-status"
        className="sr-only outline-none"
      >
        {announcement}
      </p>
      <h1 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
        {t("approvals.title")}
      </h1>
      <p className="mt-1 text-sm text-muted">{t("approvals.description")}</p>

      {loading && data === null ? (
        <p className="mt-6 text-sm text-muted">{t("approvals.loading")}</p>
      ) : failed && data === null ? (
        <div className="mt-6">
          <p role="alert" className="text-sm text-error">
            {t("approvals.loadFailed")}
          </p>
          <button
            type="button"
            data-testid="approvals-retry"
            onClick={() => void reload()}
            className="btn btn-sm mt-2 pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : data === null ? null : (
        <div className="mt-6 flex flex-col gap-8">
          {failed ? (
            <p role="status" data-testid="approvals-stale" className="text-xs text-muted">
              {t("approvals.stale")}
            </p>
          ) : null}
          <section aria-label={t("approvals.waitingHeading")}>
            <h2 className="text-sm font-semibold text-secondary">{t("approvals.waitingHeading")}</h2>
            <p className="mt-1 text-xs text-muted">{t("approvals.standingRuleNote")}</p>
            <p className="mt-1 text-xs text-muted">{t("approvals.denyNote")}</p>
            {partialFailed ? (
              <p role="status" data-testid="approvals-partial" className="mt-1 text-xs text-muted">
                {t("approvals.partialFailed")}
              </p>
            ) : null}
            {data.truncated ? (
              <p className="mt-1 text-xs text-muted">
                {t("approvals.truncated", { count: data.sessionsChecked })}
              </p>
            ) : null}
            {data.requests.length === 0 ? (
              partialFailed ? null : (
                <div className="mt-3">
                  <p className="text-sm font-medium">{t("approvals.emptyTitle")}</p>
                  <p className="mt-1 text-sm text-muted">{t("approvals.emptyBody")}</p>
                </div>
              )
            ) : (
              <ul className="mt-3 flex flex-col gap-2">
                {data.requests.map((request) => (
                  <RequestRow
                    key={`${request.sessionID}:${request.id}`}
                    request={request}
                    onStart={parkFocus}
                    onSettled={settled}
                  />
                ))}
              </ul>
            )}
          </section>

          {data.handoffsSupported ? (
            <section aria-label={t("approvals.handoffsHeading")}>
              <h2 className="text-sm font-semibold text-secondary">{t("approvals.handoffsHeading")}</h2>
              <p className="mt-1 text-xs text-muted">{t("approvals.handoffsBody")}</p>
              <p className="mt-1 text-xs">
                <Link to="/settings/agents#custom-rules" className="underline-offset-2 hover:underline">
                  {t("approvals.rulesLink")}
                </Link>
              </p>
              {data.handoffs.length > 0 ? (
                <ul className="mt-3 flex flex-col gap-2">
                  {data.handoffs.map((handoff) => (
                    <HandoffRow
                      key={`${handoff.sessionID}:${handoff.id}`}
                      handoff={handoff}
                      onStart={parkFocus}
                      onSettled={settled}
                    />
                  ))}
                </ul>
              ) : null}
            </section>
          ) : null}
        </div>
      )}
    </div>
  )
}
