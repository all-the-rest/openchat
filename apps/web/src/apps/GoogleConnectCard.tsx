import { useCallback, useEffect, useRef, useState, type RefObject } from "react"
import type { GoogleConnectState, GoogleStatus } from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import { GoogleDisconnectDialog } from "./GoogleDisconnectDialog"
import {
  googleActionError,
  isForbidden,
  isUnsupported,
  type AppNotice,
} from "./errors"

/**
 * Human-readable labels for the locked Google scopes (#87 decision 7). Both
 * the short names (contract) and the full Google URLs a host might report
 * map to the same copy; an unknown scope shows as its bounded identifier.
 */
const SCOPE_KEYS: Record<string, MessageKey> = {
  "gmail.modify": "apps.google.scope.gmailModify",
  "https://www.googleapis.com/auth/gmail.modify": "apps.google.scope.gmailModify",
  "calendar.events": "apps.google.scope.calendarEvents",
  "https://www.googleapis.com/auth/calendar.events": "apps.google.scope.calendarEvents",
  "calendar.calendarlist.readonly": "apps.google.scope.calendarList",
  "https://www.googleapis.com/auth/calendar.calendarlist.readonly":
    "apps.google.scope.calendarList",
}

type LoadState = "loading" | "ready" | "error" | "gone"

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
  fallbackFocusRef,
}: {
  onChanged: () => void
  /**
   * Reports every settled Google state (or `null` when the card hides) so
   * the page can mark the Gmail/Calendar rows by their sign-in truth (#288).
   */
  onStatus?: (state: GoogleConnectState | null) => void
  /** Page heading to settle on when this card unmounts beneath parked focus. */
  fallbackFocusRef?: RefObject<HTMLHeadingElement | null>
}) {
  const t = useT()
  const [load, setLoad] = useState<LoadState>("loading")
  /** False until the first status fetch settles; gates the initial shell. */
  const [settled, setSettled] = useState(false)
  const [status, setStatus] = useState<GoogleStatus | null>(null)
  const [busy, setBusy] = useState<"connect" | "disconnect" | "recheck" | null>(null)
  const [problem, setProblem] = useState<AppNotice | null>(null)
  const [confirmOpen, setConfirmOpen] = useState(false)
  const [justDisconnected, setJustDisconnected] = useState(false)
  const alive = useRef(true)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const disconnectOpenerRef = useRef<HTMLElement | null>(null)
  const retryButtonRef = useRef<HTMLButtonElement>(null)
  // Retry unmounts on click (the loading state replaces it); on an error
  // settle focus returns to the remounted Retry, displaced-only.
  const retryRestoreRef = useRef(false)
  // A connect/disconnect action parks focus inside this card; if the card
  // then unmounts (`gone`) focus settles displaced-only on the page heading.
  const goneFallbackRef = useRef(false)

  useEffect(() => {
    alive.current = true
    return () => {
      alive.current = false
    }
  }, [])

  const loadStatus = useCallback(async () => {
    try {
      const next = await api.googleStatus()
      if (!alive.current) return
      retryRestoreRef.current = false
      goneFallbackRef.current = false
      setSettled(true)
      setStatus(next)
      setLoad("ready")
      onStatus?.(next.state)
    } catch (error) {
      if (!alive.current) return
      setSettled(true)
      if (isUnsupported(error) || isForbidden(error)) {
        setLoad("gone")
        onStatus?.(null)
      } else {
        // Transient failure: keep the last settled state on the page — a
        // `null` here would un-mark the Google rows (#288 verification).
        setLoad("error")
      }
    }
  }, [onStatus])

  // Retry settle (error only): the click unmounted the button, so focus sits
  // on <body>; return it to the remounted Retry displaced-only — focus the
  // owner moved during the load stays put.
  useEffect(() => {
    if (load !== "error" || !retryRestoreRef.current) return
    retryRestoreRef.current = false
    const active = document.activeElement
    if (active === document.body || active === null) retryButtonRef.current?.focus()
  }, [load])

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

  // Before the first settle there is no card at all (see the header note):
  // an unsupported host must not flash the shell, then unmount it.
  if (!settled || load === "gone") return null

  return (
    <section
      aria-labelledby="apps-google-heading"
      aria-busy={busy === "connect"}
      data-testid="apps-google-card"
      className="flex flex-col gap-2 rounded-row border border-subtle bg-surface px-3 py-3"
    >
      <h2 id="apps-google-heading" ref={headingRef} tabIndex={-1} className="text-sm font-semibold">
        {t("apps.google.title")}
      </h2>
      <p className="text-sm text-muted">{t("apps.google.description")}</p>

      {load === "loading" ? (
        <p role="status" aria-live="polite" className="flex items-center gap-2 text-sm text-muted">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("apps.google.loading")}
        </p>
      ) : load === "error" ? (
        <div className="flex flex-col items-start gap-2">
          <ErrorBanner message={t("apps.google.loadFailed")} />
          <p className="text-sm text-muted">{t("apps.google.loadFailedHint")}</p>
          <button
            type="button"
            ref={retryButtonRef}
            onClick={() => {
              retryRestoreRef.current = true
              setLoad("loading")
              void loadStatus()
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
            <>
              <p className="text-sm text-muted">{t("apps.google.notConfiguredBody")}</p>
              <div className="flex flex-col gap-1">
                <h3 className="text-xs font-semibold">{t("apps.google.setupHeading")}</h3>
                <ol className="flex list-decimal flex-col gap-0.5 pl-5 text-sm text-muted">
                  <li>{t("apps.google.setupStepProject")}</li>
                  <li>{t("apps.google.setupStepConsent")}</li>
                  <li>
                    {t("apps.google.setupStepClient", {
                      origin: typeof window === "undefined" ? "" : window.location.origin,
                    })}
                  </li>
                  <li>
                    {t("apps.google.setupStepEnv", {
                      origin: typeof window === "undefined" ? "" : window.location.origin,
                    })}
                  </li>
                </ol>
              </div>
              <div>
                <button
                  type="button"
                  data-testid="apps-google-recheck"
                  onClick={() => {
                    if (busy !== null) return
                    setBusy("recheck")
                    void loadStatus().finally(() => {
                      if (alive.current) setBusy(null)
                    })
                  }}
                  aria-disabled={busy !== null || undefined}
                  className="btn btn-sm pointer-coarse:min-h-11 aria-disabled:opacity-60"
                >
                  {t("apps.google.recheck")}
                </button>
              </div>
            </>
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
            <>
              <p className="text-sm text-muted">{t("apps.google.needsAuthBody")}</p>
              {status.account ? (
                <p className="min-w-0 break-words text-sm">{t("apps.google.account", { account: status.account })}</p>
              ) : null}
              <p className="text-xs text-muted">{t("apps.google.leavePageNote")}</p>
              {connectingStatus}
              <div>
                <button
                  type="button"
                  data-testid="apps-google-reconnect"
                  onClick={() => void connect()}
                  aria-disabled={busy !== null || undefined}
                  className="btn btn-primary btn-sm pointer-coarse:min-h-11 aria-disabled:opacity-60"
                >
                  {busy === "connect" ? t("apps.google.connecting") : t("apps.google.reconnect")}
                </button>
              </div>
            </>
          ) : (
            <>
              <p className="text-sm">{t("apps.google.connectedBody")}</p>
              {status.account ? (
                <p className="min-w-0 break-words text-sm">{t("apps.google.account", { account: status.account })}</p>
              ) : null}
              {status.scopes.length > 0 ? (
                <div className="flex flex-col gap-1">
                  <h3 className="text-xs font-semibold">{t("apps.google.scopes")}</h3>
                  <ul className="flex flex-col gap-0.5">
                    {status.scopes.map((scope) => {
                      const key = SCOPE_KEYS[scope]
                      return (
                        <li key={scope} className="min-w-0 break-words text-xs text-muted">
                          {key ? t(key) : scope}
                        </li>
                      )
                    })}
                  </ul>
                </div>
              ) : null}
              <div>
                <button
                  type="button"
                  data-testid="apps-google-disconnect"
                  onClick={(event) => {
                    disconnectOpenerRef.current = event.currentTarget
                    setProblem(null)
                    setConfirmOpen(true)
                  }}
                  disabled={busy !== null}
                  className="btn btn-sm pointer-coarse:min-h-11"
                >
                  {t("apps.google.disconnect")}
                </button>
              </div>
            </>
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
}
