import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import type { GoogleConnectState, GoogleStatus } from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import { GoogleConnectHeaderCopy } from "./GoogleConnectHeaderCopy"
import { GoogleNeedsAuth } from "./GoogleNeedsAuth"
import { GoogleConnected } from "./GoogleConnected"
import { GoogleDisconnectDialog } from "./GoogleDisconnectDialog"
import { GoogleNotConfigured } from "./GoogleNotConfigured"
import { GoogleRecheckStatus, type GoogleRecheckOutcome } from "./GoogleRecheckStatus"
import { useRetryFocusRestore } from "./useRetryFocusRestore"
import {
  googleActionError,
  isForbidden,
  isUnsupported,
  type AppNotice,
} from "./errors"

type LoadState = "loading" | "retrying" | "ready" | "error" | "gone"

/**
 * The Google connect card of `/apps` (#87). Rendered states:
 * disconnected → connecting (login URL in flight, then the browser leaves
 * for Google) → connected (account + scope labels) → needs_auth (reconnect)
 * → disconnected after revoke — plus `not_configured` (#288), where the
 * instance itself has no Google OAuth client yet and the card shows the
 * admin setup guide instead of a dead Connect button. `connecting`,
 * `connected` and `needs_auth` all come from the host status or the
 * in-flight request — never guessed.
 *
 * Capability-honest like the rest of `/apps`: a backend answering
 * `unsupported` (live OpenCode) hides the card entirely instead of rendering
 * a dead button, and so does `forbidden` — these routes are admin-only, so a
 * non-admin must not be stranded on a retryable error panel either. A
 * transient load failure keeps an honest error with Retry. Until the first
 * status fetch settles the card renders nothing at all — no shell, no
 * spinner — so an unsupported host never flashes card chrome it then
 * removes; a supported host's card simply appears once, when the status
 * arrives.
 */
export function GoogleConnectCard({
  onChanged,
  onStatus,
  recheckResetVersion = 0,
  fallbackFocusRef,
}: {
  onChanged: () => void
  /**
   * Reports every settled Google state (or `null` when the card hides) so
   * the page can mark the Gmail/Calendar rows by their sign-in truth (#288).
   */
  onStatus?: (state: GoogleConnectState | null) => void
  /** Clears a settled recheck announcement when the Apps page starts another action. */
  recheckResetVersion?: number
  /** Page heading to settle on when this card unmounts beneath parked focus. */
  fallbackFocusRef?: RefObject<HTMLHeadingElement | null>
}) {
  const t = useT()
  const [load, setLoad] = useState<LoadState>("loading")
  /** False until the first status fetch settles; gates the initial shell. */
  const [settled, setSettled] = useState(false)
  const [status, setStatus] = useState<GoogleStatus | null>(null)
  const [busy, setBusy] = useState<"connect" | "disconnect" | "recheck" | null>(null)
  const [recheckOutcome, setRecheckOutcome] = useState<GoogleRecheckOutcome | null>(null)
  const [problem, setProblem] = useState<AppNotice | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [justDisconnected, setJustDisconnected] = useState(false)
  const alive = useRef(true)
  const recheckResetVersionRef = useRef(recheckResetVersion)
  recheckResetVersionRef.current = recheckResetVersion
  const statusRequestRef = useRef(0)
  const recheckOperationRef = useRef(0)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const disconnectOpenerRef = useRef<HTMLElement | null>(null)
  const retryFocus = useRetryFocusRestore(
    load === "retrying" ? "loading" : load, headingRef, fallbackFocusRef,
  )
  // Recheck can replace its focused button with Retry or a different status.
  // Restore only when focus was on Recheck and the replacement displaced it.
  const recheckRestoreStateRef = useRef<GoogleStatus["state"] | null>(null)
  // Connect/disconnect parks focus here; if the card unmounts, settle on the page heading.
  const goneFallbackRef = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const loadStatus = useCallback(async (isRecheck = false) => {
    const resetVersion = recheckResetVersionRef.current
    const requestId = ++statusRequestRef.current
    try {
      const next = await api.googleStatus()
      if (
        !alive.current ||
        statusRequestRef.current !== requestId ||
        (isRecheck && resetVersion !== recheckResetVersionRef.current)
      ) {
        return
      }
      if (isRecheck) {
        setRecheckOutcome(next.state)
      }
      goneFallbackRef.current = false
      setSettled(true)
      setStatus(next)
      setLoad("ready")
      onStatus?.(next.state)
    } catch (error) {
      if (
        !alive.current ||
        statusRequestRef.current !== requestId ||
        (isRecheck && resetVersion !== recheckResetVersionRef.current)
      ) {
        return
      }
      const unavailable = isUnsupported(error) || isForbidden(error)
      if (isRecheck) {
        setRecheckOutcome(unavailable ? "unavailable" : "error")
      }
      setSettled(true)
      if (unavailable) {
        setLoad("gone")
        onStatus?.(null)
      } else {
        // Keep the last settled state on transient failure; `null` would un-mark Google rows (#288).
        setLoad("error")
      }
    }
  }, [onStatus])

  useEffect(() => {
    setRecheckOutcome(null)
    recheckOperationRef.current += 1
    setLoad((current) => current === "retrying" ? "error" : current)
    setBusy((current) => (current === "recheck" ? null : current))
  }, [recheckResetVersion])

  const startRecheck = () => {
    const resetVersion = recheckResetVersionRef.current
    const operationId = ++recheckOperationRef.current
    setBusy("recheck")
    void loadStatus(true).finally(() => {
      if (
        alive.current &&
        recheckOperationRef.current === operationId &&
        recheckResetVersionRef.current === resetVersion
      ) {
        setBusy(null)
      }
    })
  }

  useEffect(() => {
    const previousState = recheckRestoreStateRef.current
    if (previousState === null || busy === "recheck") return
    recheckRestoreStateRef.current = null

    const active = document.activeElement
    if (active !== document.body && active !== null) return
    if (load === "error") {
      retryFocus.retryButtonRef.current?.focus()
    } else if (load === "ready" && status?.state !== previousState) {
      headingRef.current?.focus()
    } else if (load === "gone") {
      fallbackFocusRef?.current?.focus()
    }
  }, [busy, load, status?.state, fallbackFocusRef])

  // Gone settle: the card unmounted beneath focus parked inside it (e.g. the
  // disconnect dialog answering `unsupported` mid-confirm). Settle that
  // displaced focus on the page heading; never steal focus moved elsewhere.
  useEffect(() => {
    if (load !== "gone" || !goneFallbackRef.current) return
    goneFallbackRef.current = false
    const active = document.activeElement
    if (active !== document.body && active !== null) return
    if (fallbackFocusRef?.current) fallbackFocusRef.current.focus()
    else headingRef.current?.focus()
  }, [load, fallbackFocusRef])

  useEffect(() => {
    void loadStatus()
  }, [loadStatus])

  const connect = async () => {
    if (busy !== null) return
    setRecheckOutcome(null)
    // The button keeps focus through `aria-disabled` (below), so no restore
    // is needed on failure; the flag only covers the card unmounting.
    goneFallbackRef.current = true
    setBusy("connect")
    setProblem(null)
    setJustDisconnected(false)
    try {
      const { url } = await api.googleLoginUrl()
      if (!alive.current) return
      // Hans-built verbatim (Google, or the fake's same-origin callback).
      // The page unloads now; `busy` stays set so no second click can race.
      window.location.assign(url)
    } catch (error) {
      if (!alive.current) return
      setBusy(null)
      if (isUnsupported(error) || isForbidden(error)) {
        setLoad("gone")
        onStatus?.(null)
      } else {
        goneFallbackRef.current = false
        setProblem(googleActionError(error))
      }
    }
  }

  const cancelDisconnect = useCallback(() => {
    if (busy === "disconnect") return
    setConfirmOpen(false)
    setProblem(null)
    const opener = disconnectOpenerRef.current
    disconnectOpenerRef.current = null
    if (opener !== null && opener.isConnected) opener.focus()
    else headingRef.current?.focus()
  }, [busy])

  const confirmDisconnect = async () => {
    if (busy !== null) return
    setRecheckOutcome(null)
    // Focus is parked in the dialog; if this answers `unsupported` the card
    // unmounts and the gone settle moves focus to the page heading.
    goneFallbackRef.current = true
    setBusy("disconnect")
    setProblem(null)
    try {
      await api.disconnectGoogle()
      if (!alive.current) return
      setBusy(null)
      setConfirmOpen(false)
      disconnectOpenerRef.current = null
      setJustDisconnected(true)
      // The button that opened the dialog unmounts with the new status;
      // park focus on the card heading (displaced-only fallback).
      headingRef.current?.focus()
      await loadStatus()
      onChanged()
    } catch (error) {
      if (!alive.current) return
      setBusy(null)
      if (isUnsupported(error) || isForbidden(error)) {
        setConfirmOpen(false)
        setLoad("gone")
        onStatus?.(null)
      } else {
        goneFallbackRef.current = false
        setProblem(googleActionError(error))
      }
    }
  }

  // Visible live "Connecting…" while the login URL is in flight; the button
  // itself stays focusable via `aria-disabled`, so focus never drops.
  const connectingStatus =
    busy === "connect" ? (
      <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted">
        <span className="loading loading-spinner loading-sm" aria-hidden="true" />
        {t("apps.google.connecting")}
      </p>
    ) : null

  const card =
    !settled || load === "gone" ? null : (
      <section
        aria-labelledby="apps-google-heading"
        aria-busy={busy === "connect" || busy === "recheck"}
        data-testid="apps-google-card"
        className="flex flex-col gap-2 rounded-row border border-subtle bg-surface px-3 py-3"
      >
      <GoogleConnectHeaderCopy headingRef={headingRef} />

      {load === "retrying" ? (
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("apps.google.loading")}
        </p>
      ) : load === "error" ? (
        <div className="flex flex-col items-start gap-2">
          {recheckOutcome === "error" ? null : (
            <ErrorBanner message={t("apps.google.loadFailed")} />
          )}
          <p className="text-sm text-muted">{t("apps.google.loadFailedHint")}</p>
          <button
            type="button"
            ref={retryFocus.retryButtonRef}
            onClick={() => {
              retryFocus.markRetry()
              setRecheckOutcome(null)
              setLoad("retrying")
              startRecheck()
            }}
            className="btn btn-sm pointer-coarse:min-h-11"
          >
            {t("apps.retry")}
          </button>
        </div>
      ) : status ? (
        <>
          {/* While the disconnect dialog is open it owns the error surface:
              a failure must not announce twice (card + dialog alerts). */}
          {problem === null || confirmOpen ? null : (
            <ErrorBanner message={t(problem.key, problem.vars)} onDismiss={() => setProblem(null)} />
          )}
          {justDisconnected ? (
            <p role="status" aria-live="polite" data-testid="apps-google-notice" className="text-sm text-muted">
              {t("apps.google.noticeDisconnected")}
            </p>
          ) : null}

          {status.state === "not_configured" ? (
            <GoogleNotConfigured
              desktopClientMissing={status.configuration?.missingClient === "desktop"}
              busy={busy !== null}
              onRecheck={(button) => {
                setRecheckOutcome(null)
                recheckRestoreStateRef.current =
                  document.activeElement === button ? status.state : null
                startRecheck()
              }}
            />
          ) : status.state === "disconnected" ? (
            <>
              <p className="text-sm text-muted">{t("apps.google.disconnectedBody")}</p>
              <p className="text-xs text-muted">{t("apps.google.leavePageNote")}</p>
              {connectingStatus}
              <div>
                <button
                  type="button"
                  data-testid="apps-google-connect"
                  onClick={() => void connect()}
                  aria-disabled={busy !== null || undefined}
                  className="btn btn-primary btn-sm pointer-coarse:min-h-11 aria-disabled:opacity-60"
                >
                  {busy === "connect" ? t("apps.google.connecting") : t("apps.google.connect")}
                </button>
              </div>
            </>
          ) : status.state === "needs_auth" ? (
            <GoogleNeedsAuth
              account={status.account}
              desktopImportRecovery={status.recovery === "desktop_import"}
              busy={busy !== null}
              connectingStatus={connectingStatus}
              onConnect={() => void connect()}
            />
          ) : (
            <GoogleConnected
              account={status.account}
              scopes={status.scopes}
              busy={busy !== null}
              onDisconnect={(button) => {
                disconnectOpenerRef.current = button
                setProblem(null)
                setConfirmOpen(true)
              }}
            />
          )}
        </>
      ) : null}

      {confirmOpen ? (
        <GoogleDisconnectDialog
          removing={busy === "disconnect"}
          problem={problem}
          onCancel={cancelDisconnect}
          onConfirm={() => void confirmDisconnect()}
        />
      ) : null}
      </section>
    )

  return (
    <>
      <GoogleRecheckStatus busy={busy === "recheck" && load !== "retrying"} outcome={recheckOutcome} />
      {card}
    </>
  )
}
