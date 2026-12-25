import type { CSSProperties } from "react"
import { useEffect, useRef, useState } from "react"
import { useEventStream } from "../api/events"
import { isHeaderMode, reloadForGate } from "../auth/header-mode"
import { AlertIcon, CheckIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"

/** How long the "reconnected" confirmation stays visible (spec 10 M). */
export const RECONNECTED_VISIBLE_MS = 5_000

// Conservative wrapped-line columns for the narrowest supported viewport
// (320 pt): with daisyUI `btn-xs` action widths the notice text column is
// only ~131 pt beside the icon, gaps and dismiss action (~98 pt beside the
// wider header-mode sign-in action), i.e. roughly 15 / 10 glyphs per line
// at 14 pt in the resolved system-ui metrics.
const NOTICE_COLUMNS = 15
const SIGN_IN_COLUMNS = 10

/**
 * Explicit island canvas height in points, computed from the wrapped line
 * count of the actual notice text (mirrored by `MIN_SEAT`/`MAX_SEAT` in
 * `apps/web-rune/src/connection_notice.rs`, 40..=300) so the opaque canvas
 * covers the visible `<p>` mirror and every line fits without scrolling:
 * 20 pt per `text-sm` line + 16 pt `py-2` + 2 pt border, floored at 40 pt
 * fine (single line) / 48 pt coarse (44 pt touch-target action button).
 * `signInAction` selects the narrower header-mode column estimate.
 * The island has no focusable nodes, so no 3 pt Rune focus-ring slack is needed.
 */
export function connectionNoticeSeat(
  text: string,
  coarse: boolean,
  signInAction = false,
): number {
  const columns = signInAction ? SIGN_IN_COLUMNS : NOTICE_COLUMNS
  const lines = Math.max(1, Math.ceil([...text].length / columns))
  return Math.min(300, Math.max(coarse ? 48 : 40, 20 * lines + 18))
}

type Notice = "lost" | "reconnected"

const LOST_CLASS =
  "mb-2 flex h-[var(--connection-notice-seat)] w-full items-center gap-3 rounded-card border border-warning/40 bg-warning/10 px-3 py-2 text-sm text-warning"
const RECONNECTED_CLASS =
  "mb-2 flex h-[var(--connection-notice-seat)] w-full items-center gap-3 rounded-card border border-success/40 bg-success/10 px-3 py-2 text-sm text-success"

/**
 * Connection recovery notice (spec 10 M). Lives in the chat surface next to the
 * error banner: an outage is announced assertively, the recovery politely, and
 * both can be dismissed without disturbing the composer.
 *
 * Each live region is the notice itself and stays mounted for the lifetime of
 * the surface: a region inserted together with its text is not announced
 * reliably, a text change inside an existing region is. An empty region is
 * taken out of flow (`empty:absolute`), so it is not a flex item and does not
 * add gap space to the surrounding column. The first text insertion waits one
 * commit so a surface that mounts mid-outage still gets an existing region.
 * Focus is tracked continuously because by the time an effect runs, React's
 * commit has already removed the focused button and dropped focus to <body>.
 */
export function ConnectionNotice({
  reconnectedMs = RECONNECTED_VISIBLE_MS,
}: {
  reconnectedMs?: number
} = {}) {
  const t = useT()
  const headerMode = isHeaderMode()
  const coarse = useMediaQuery("(pointer: coarse)")
  const { connection, reconnect } = useEventStream()
  const [reconnected, setReconnected] = useState(false)
  const [dismissed, setDismissed] = useState<Notice | null>(null)
  const [live, setLive] = useState(false)
  const seenReconnect = useRef(reconnect)
  const alertRef = useRef<HTMLDivElement>(null)
  const statusRef = useRef<HTMLDivElement>(null)
  const actionRef = useRef<HTMLButtonElement>(null)
  const focusInNotice = useRef(false)
  const lastFocusOutside = useRef<HTMLElement | null>(null)
  const restoreFocus = useRef(false)

  // One commit with the regions empty first: announcements only work when the
  // region already exists in the accessibility tree.
  useEffect(() => setLive(true), [])

  // Continuous focus tracking: the focused control is already gone when the
  // notice-switch effect could read document.activeElement.
  useEffect(() => {
    const track = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof HTMLElement)) return
      const inside =
        alertRef.current?.contains(target) === true ||
        statusRef.current?.contains(target) === true
      focusInNotice.current = inside
      if (!inside && target !== document.body) lastFocusOutside.current = target
    }
    document.addEventListener("focusin", track)
    return () => document.removeEventListener("focusin", track)
  }, [])

  useEffect(() => {
    if (reconnect === seenReconnect.current) return
    seenReconnect.current = reconnect
    setReconnected(true)
    setDismissed(null)
    const timer = window.setTimeout(() => {
      // Never pull the notice away while its action has focus: the focused
      // element would disappear from under the keyboard user.
      if (actionRef.current === document.activeElement) return
      setReconnected(false)
    }, reconnectedMs)
    return () => window.clearTimeout(timer)
  }, [reconnect, reconnectedMs])

  useEffect(() => {
    // A fresh outage starts a fresh notice, even after the user dismissed one.
    if (connection === "closed") setDismissed(null)
  }, [connection])

  const lost = connection === "closed"
  const notice: Notice | null = lost ? "lost" : reconnected ? "reconnected" : null
  const visible = live && notice !== null && dismissed !== notice ? notice : null

  const lostText = headerMode ? t("chat.connectionExpiredSignIn") : t("chat.connectionLost")
  const reconnectedText = t("chat.reconnected")
  const noticeText = visible === "lost" ? lostText : visible === "reconnected" ? reconnectedText : ""
  const seat = connectionNoticeSeat(noticeText, coarse, visible === "lost" && headerMode)
  const seatStyle = { "--connection-notice-seat": `${seat}px` } as CSSProperties

  // After a switch, keep keyboard focus on the notice's action. A switch can
  // pass through an empty commit (outage text clears before the reconnected
  // text arrives), so only an explicit dismissal clears the tracked focus.
  useEffect(() => {
    if (visible !== null) {
      if (focusInNotice.current) actionRef.current?.focus()
      return
    }
    if (!restoreFocus.current) return
    restoreFocus.current = false
    focusInNotice.current = false
    const target = lastFocusOutside.current
    if (target?.isConnected) target.focus()
  }, [visible])

  const dismiss = () => {
    restoreFocus.current = focusInNotice.current
    setDismissed(visible)
  }

  return (
    <>
      <div
        ref={alertRef}
        aria-live="assertive"
        aria-atomic="true"
        data-testid="connection-lost"
        className={visible === "lost" ? LOST_CLASS : "empty:absolute"}
        style={visible === "lost" ? seatStyle : undefined}
      >
        {visible === "lost" ? (
          <>
            <div className="relative flex min-w-0 flex-1 items-center gap-3">
              <AlertIcon className="size-4 shrink-0" />
              <p className="flex-1">{lostText}</p>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-y-2 -inset-x-3 flex items-center"
              >
                <RuneSurface
                  island="openchat-connection-notice"
                  props={{ text: lostText, tone: "warning", seat }}
                  className="h-[var(--connection-notice-seat)] w-full"
                />
              </div>
            </div>
            {headerMode ? (
              <button
                ref={actionRef}
                type="button"
                data-testid="connection-sign-in"
                onClick={() => reloadForGate("manual")}
                className="btn btn-ghost btn-xs text-warning pointer-coarse:min-h-11"
              >
                {t("auth.headerSignIn")}
              </button>
            ) : (
              <button
                ref={actionRef}
                type="button"
                onClick={dismiss}
                className="btn btn-ghost btn-xs text-warning pointer-coarse:min-h-11"
              >
                {t("chat.dismiss")}
              </button>
            )}
          </>
        ) : null}
      </div>

      <div
        ref={statusRef}
        aria-live="polite"
        aria-atomic="true"
        data-testid="connection-reconnected"
        className={visible === "reconnected" ? RECONNECTED_CLASS : "empty:absolute"}
        style={visible === "reconnected" ? seatStyle : undefined}
      >
        {visible === "reconnected" ? (
          <>
            <div className="relative flex min-w-0 flex-1 items-center gap-3">
              <CheckIcon className="size-4 shrink-0" />
              <p className="flex-1">{reconnectedText}</p>
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-y-2 -inset-x-3 flex items-center"
              >
                <RuneSurface
                  island="openchat-connection-notice"
                  props={{ text: reconnectedText, tone: "success", seat }}
                  className="h-[var(--connection-notice-seat)] w-full"
                />
              </div>
            </div>
            <button
              ref={actionRef}
              type="button"
              onClick={dismiss}
              className="btn btn-ghost btn-xs text-success pointer-coarse:min-h-11"
            >
              {t("chat.dismiss")}
            </button>
          </>
        ) : null}
      </div>
    </>
  )
}
