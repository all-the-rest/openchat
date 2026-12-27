import { useCallback, useEffect, useRef, useState } from "react"
import { useNavigate } from "react-router-dom"
import type { AppsResponse } from "@openchat/contracts"
import { useConnectorGoogleStatus } from "../settings/useConnectorGoogleStatus"
import { api } from "../api/client"
import { useT } from "../i18n/provider"
import { useHeadingFocus, useSettleFocus } from "../settings/useSettleFocus"
import { RuneSurface } from "../rune/RuneSurface"

type LoadStatus = "loading" | "ready" | "error"

/**
 * Development parity route for the Rune Connectors sub-view (#165). React
 * keeps the `/apps` fetch and the route; the island renders the status and
 * reports retry/navigation back through `openchat-connectors-change`.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows. The flipped surface
 * will size the island to the real layout instead.
 */
export function RuneConnectorsPage() {
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()
  const navigate = useNavigate()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [data, setData] = useState<AppsResponse | null>(null)
  const { googleState, googleStatus, googleAction, googleAnnouncement, loadGoogle, retryGoogle } =
    useConnectorGoogleStatus()
  const statusMirror = useRef(status)
  statusMirror.current = status
  const { statusProps, park, settle } = useSettleFocus([status, googleStatus])

  const load = useCallback(() => {
    setStatus("loading")
    return api.apps().then(
      (value) => {
        setData(value)
        setStatus("ready")
      },
      () => setStatus("error"),
    )
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const servers = (data?.servers ?? []).map((server) => ({
    name: server.name,
    title: server.title ?? "",
    status: server.status,
  }))

  return (
    <div
      data-testid="rune-connectors"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("settings.navConnectors")}
      </h2>
      <p {...statusProps} role="status" data-testid="connectors-status" className="sr-only" />
      <p
        role="status"
        aria-live="polite"
        aria-busy={googleStatus === "loading"}
        data-testid="rune-connectors-google-announcement"
        className="sr-only"
      >
        {t(googleAnnouncement)}
      </p>
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-connectors"
          className="h-[1600px] w-full"
          props={{
            status,
            available: data?.available ?? false,
            servers,
            googleState,
            googleStatus,
            googleRetryAvailable: googleAction !== null,
            googleRefreshAvailable: googleAction === "refresh",
          }}
          onChange={(event) => {
            const path = event.payload.path
            if (event.action === "retry-google") retryGoogle()
            if (event.action === "retry") {
              park()
              settle(
                () => document.querySelector<HTMLElement>('[data-testid="connectors-retry"]') ??
                  headingRef.current,
                () => statusMirror.current !== "loading",
              )
              void load()
              void loadGoogle()
            }
            if (event.action === "navigate" && typeof path === "string") navigate(path)
          }}
        />
      </div>
    </div>
  )
}
