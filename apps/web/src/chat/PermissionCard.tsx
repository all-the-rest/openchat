import type { PermissionDecision } from "@openchat/contracts"
import type { CSSProperties } from "react"
import { useEffect, useId, useRef } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import type { PermissionValue } from "./permissions"
import { standingRuleCaveat } from "./standingRule"
import { StandingRuleText } from "./StandingRuleText"

// Conservative code-point columns for the narrowest 262 pt permission card
// text column (320 px viewport − 32 pt ChatComposerDock `px-4` − 2 pt card
// border − 24 pt `p-3`, with 3 pt canvas slack). Mirrored by
// `TEXT_COLUMNS`/`RESOURCES_COLUMNS` in
// `apps/web-rune/src/permission_request_copy.rs`.
const COPY_COLUMNS = 20
const RESOURCES_COLUMNS = 30
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const RESOURCES_LINE = 17 // --text-xs--line-height: 1.0625rem
const COPY_GAP = 4 // mt-1 before tool and before resources
export const PERMISSION_REQUEST_COPY_MIN_SEAT = 68
export const PERMISSION_REQUEST_COPY_MAX_SEAT = 400

/** Localized strings of one request's non-interactive copy block. */
export interface PermissionRequestCopyText {
  titleText: string
  toolText: string
  actionText: string
  resourcesText: string | null
}

/**
 * Exact island canvas height in points for the title + tool + action +
 * optional resources paragraphs (mirrored by `MIN_SEAT`/`MAX_SEAT` and
 * `host_seat` in `apps/web-rune/src/permission_request_copy.rs`, 68..=400).
 * Returns `null` above the cap: the host then keeps the visible `break-words`
 * DOM copy and mounts no island (archive-dialog pattern).
 */
export function permissionRequestCopySeat(copy: PermissionRequestCopyText): number | null {
  const lines = (text: string, columns: number) =>
    Math.max(1, Math.ceil([...text].length / columns))
  const required =
    BODY_LINE *
      (lines(copy.titleText, COPY_COLUMNS) +
        lines(copy.toolText, COPY_COLUMNS) +
        lines(copy.actionText, COPY_COLUMNS)) +
    COPY_GAP +
    (copy.resourcesText === null
      ? 0
      : COPY_GAP + RESOURCES_LINE * lines(copy.resourcesText, RESOURCES_COLUMNS))
  if (required > PERMISSION_REQUEST_COPY_MAX_SEAT) return null
  return Math.max(PERMISSION_REQUEST_COPY_MIN_SEAT, required)
}

/** Visual mirror of one request's four non-interactive paragraphs (#165, #261). */
function PermissionRequestCopy({ copy, seat }: { copy: PermissionRequestCopyText; seat: number }) {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none absolute inset-x-0 top-0 h-[var(--permission-request-copy-seat)]"
    >
      <RuneSurface
        island="openchat-permission-request-copy"
        props={{ ...copy, seat }}
        className="h-[var(--permission-request-copy-seat)] w-full"
      />
    </div>
  )
}

/**
 * Approval above the composer. Real buttons keep every action in the tab
 * order, and the composer is disabled while a request is outstanding so a
 * prompt cannot be sent before the user decides.
 *
 * The card is an `alertdialog` (spec 09): it takes focus when a request
 * appears and hands focus back to the previously focused element once a
 * decision is made.
 */
export function PermissionCard({ value }: { value: PermissionValue }) {
  const t = useT()
  const baseID = useId()
  const cardRef = useRef<HTMLDivElement>(null)
  const previousFocus = useRef<HTMLElement | null>(null)
  const lastFocused = useRef<HTMLElement | null>(null)
  const restoreOnSettle = useRef(false)
  const hasRequests = value.requests.length > 0

  // Track focus continuously. By the time the card's effect runs, the same
  // state update has disabled the composer, which blurs it to <body> during
  // React's commit — reading document.activeElement there is too late.
  useEffect(() => {
    const track = (event: FocusEvent) => {
      const el = event.target
      if (el instanceof HTMLElement && el !== document.body && !cardRef.current?.contains(el)) {
        lastFocused.current = el
      }
    }
    document.addEventListener("focusin", track)
    return () => document.removeEventListener("focusin", track)
  }, [])

  useEffect(() => {
    if (hasRequests) {
      // Use the continuously tracked element, not document.activeElement.
      previousFocus.current = lastFocused.current
      // Focus the dialog container rather than a button: a screen reader reads
      // the labelled alert first, and the next Tab still lands on the first
      // decision button (which stays in the natural tab order).
      cardRef.current?.focus()
      return
    }
    // The composer is disabled while a request is outstanding, so focusing
    // its trigger synchronously in `decide()` is a no-op. Restore only after
    // the request has settled and the previously focused control re-enabled.
    if (!restoreOnSettle.current) return
    restoreOnSettle.current = false
    const target = previousFocus.current
    previousFocus.current = null
    if (target?.isConnected && !target.hasAttribute("disabled")) target.focus()
  }, [hasRequests])

  const decide = (requestID: string, decision: PermissionDecision) => {
    restoreOnSettle.current = true
    void value.reply(requestID, decision)
  }

  if (!hasRequests) return null

  const first = value.requests[0]!
  const labelID = `${baseID}-title-${first.id}`
  // The dialog description is the first request's action plus the standing
  // notes of every request carrying a specific caveat (deduped by id).
  const caveatNoteIDs = [
    ...new Set(
      value.requests
        .filter((request) => standingRuleCaveat(request) !== null)
        .map((request) => `${baseID}-standing-${request.id}`),
    ),
  ]
  const descriptionID = [`${baseID}-action-${first.id}`, ...caveatNoteIDs].join(" ")

  return (
    <div
      ref={cardRef}
      role="alertdialog"
      aria-labelledby={labelID}
      aria-describedby={descriptionID}
      tabIndex={-1}
      data-testid="permission-card"
      className="mb-2 flex flex-col gap-2"
    >
      {value.requests.map((request) => {
        const noteID = `${baseID}-standing-${request.id}`
        const copy: PermissionRequestCopyText = {
          titleText: t("chat.permissionTitle"),
          toolText: t("chat.permissionTool", { tool: request.tool }),
          actionText: request.action,
          resourcesText:
            request.resources.length > 0
              ? t("chat.permissionResources", { resources: request.resources.join(", ") })
              : null,
        }
        const seat = permissionRequestCopySeat(copy)
        const seatStyle = { "--permission-request-copy-seat": `${seat}px` } as CSSProperties
        return (
        <div
          key={request.id}
          data-testid="permission-request"
          className="rounded-card border border-subtle bg-surface p-3 text-sm"
        >
          <div
            className={seat === null ? "" : "relative min-h-[var(--permission-request-copy-seat)]"}
            style={seat === null ? undefined : seatStyle}
          >
            <p id={`${baseID}-title-${request.id}`} className="break-words font-semibold">
              {copy.titleText}
            </p>
            <p className="mt-1 break-words">{copy.toolText}</p>
            <p id={`${baseID}-action-${request.id}`} className="break-words">{copy.actionText}</p>
            {copy.resourcesText !== null ? (
              <p className="mt-1 break-words text-xs text-muted">{copy.resourcesText}</p>
            ) : null}
            {seat === null ? null : <PermissionRequestCopy copy={copy} seat={seat} />}
          </div>
          <div className="mt-2 flex flex-wrap items-start gap-2">
            <div data-testid="permission-once-choice">
              <button
                type="button"
                data-testid="permission-allow-once"
                disabled={value.busy}
                onClick={() => decide(request.id, "once")}
                className="btn btn-primary btn-xs pointer-coarse:min-h-11"
              >
                {t("chat.permissionAllowOnce")}
              </button>
            </div>
            <div
              data-testid="permission-always-choice"
              className="flex flex-col items-start gap-1"
            >
              <button
                type="button"
                data-testid="permission-allow-always"
                aria-describedby={noteID}
                disabled={value.busy}
                onClick={() => decide(request.id, "always")}
                className="btn btn-xs pointer-coarse:min-h-11"
              >
                {t("chat.permissionAllowAlways")}
              </button>
              <StandingRuleText
                id={noteID}
                request={request}
                testId="permission-standing-rule"
                fallback
              />
            </div>
            <div data-testid="permission-deny-choice">
              <button
                type="button"
                data-testid="permission-deny"
                disabled={value.busy}
                onClick={() => decide(request.id, "deny")}
                className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
              >
                {t("chat.permissionDeny")}
              </button>
            </div>
          </div>
          {value.failure ? (
            <p role="alert" className="mt-2 text-xs text-error">
              {t("chat.permissionFailed")}
            </p>
          ) : null}
        </div>
        )
      })}
      <p className="px-1 text-xs text-muted">{t("chat.permissionHint")}</p>
    </div>
  )
}
