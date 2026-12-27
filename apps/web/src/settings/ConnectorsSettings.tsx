import type { CSSProperties } from "react"
import {
  GOOGLE_SIDECAR_NAMES,
  type AppsResponse,
} from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { useConnectorGoogleStatus } from "./useConnectorGoogleStatus"
import { api } from "../api/client"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { STATUS_LABEL } from "../search/sources"
import { useHeadingFocus, useSettleFocus } from "./useSettleFocus"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `connectors_settings_header_copy.rs`: 14 heading columns =
// 20.57 pt/col (≥ one full-width 20 px glyph), 20 description columns =
// 14.40 pt/col (≥ one full-width 14 px glyph).
const HEADING_COLUMNS = 14
const DESCRIPTION_COLUMNS = 20
const HEADING_LINE = 30 // --text-xl--line-height: 1.875rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const CONNECTORS_SETTINGS_HEADER_COPY_MIN_SEAT = 54
export const CONNECTORS_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `connectors_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function connectorsSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > CONNECTORS_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(CONNECTORS_SETTINGS_HEADER_COPY_MIN_SEAT, required)
}

type LoadStatus = "loading" | "ready" | "error"

/**
 * Connectors sub-view (#78): a read-only summary of the workspace's MCP
 * servers (name + host-reported status) reusing the `/apps` read contract.
 * Connect/disconnect and every other mutation stay on `/apps` — this view
 * links there instead of duplicating divergent action logic.
 */
export function ConnectorsSettings() {
  const t = useT()
  const headingRef = useHeadingFocus()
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

  const headingText = t("settings.navConnectors")
  const descriptionText = t("settings.connectorsDescription")
  const seat = connectorsSettingsHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--connectors-settings-header-copy-seat": `${seat ?? 0}px` } as CSSProperties

  // Retry parks focus on the status region while loading unmounts it, then
  // settles back to the restored Retry (or the heading) displaced-only.
  const retry = () => {
    park()
    settle(
      () =>
        document.querySelector<HTMLElement>('[data-testid="connectors-retry"]') ??
        headingRef.current,
      () => statusMirror.current !== "loading",
    )
    void load()
    void loadGoogle()
  }

  return (
    <div className="flex flex-col gap-6" data-testid="settings-connectors">
      <div
        className={seat === null ? "" : "relative min-h-[var(--connectors-settings-header-copy-seat)]"}
        style={seatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none break-words">
          {headingText}
        </h2>
        <p className="mt-1 text-sm text-muted break-words">{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--connectors-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-connectors-settings-header-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--connectors-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
      </div>

      <p
        role="status"
        aria-live="polite"
        data-testid="connectors-status"
        className="min-h-5 text-sm text-muted outline-none"
      />
      <p
        {...statusProps}
        role="status"
        aria-live="polite"
        aria-busy={googleStatus === "loading"}
        data-testid="connectors-google-announcement"
        className="min-h-5 text-sm text-muted"
      >
        {t(googleAnnouncement)}
      </p>

      {status === "loading" ? (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("apps.loading")}
        </p>
      ) : status === "error" ? (
        <div>
          <p role="alert" className="text-sm text-error">
            {t("apps.loadFailed")}
          </p>
          <button
            type="button"
            data-testid="connectors-retry"
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("apps.retry")}
          </button>
        </div>
      ) : data && !data.available ? (
        <p className="text-sm text-muted">{t("apps.unavailable")}</p>
      ) : data ? (
        <>
          {data.servers.length === 0 ? (
            <p className="text-sm text-muted">{t("apps.noServers")}</p>
          ) : (
            <ul className="flex flex-col gap-2">
              {data.servers.map((server) => {
                const isGoogleSidecar = GOOGLE_SIDECAR_NAMES.has(server.name)
                const googleUnsigned =
                  isGoogleSidecar &&
                  googleState !== null &&
                  googleState !== "connected"
                const googleUnknown = isGoogleSidecar && googleState === null
                const statusKey = googleUnsigned
                  ? "search.status.needsAuth"
                  : googleUnknown
                    ? "settings.connectorsUnknownStatus"
                    : STATUS_LABEL[server.status]
                return (
                  <li
                    key={server.name}
                    data-testid="connector-row"
                    className="flex flex-col gap-1 rounded-card border border-subtle bg-surface px-3 py-2"
                  >
                    <div className="flex items-center justify-between gap-3">
                      <span className="min-w-0 truncate text-sm font-medium">
                        {server.title ?? server.name}
                      </span>
                      <span className="badge badge-sm badge-outline">
                        {statusKey ? t(statusKey) : t("settings.connectorsUnknownStatus")}
                      </span>
                    </div>
                    {googleUnsigned ? (
                      <p data-testid="connector-google-note" className="text-xs text-muted">
                        {t(
                          googleState === "not_configured"
                            ? "apps.google.sidecarNotConfiguredNote"
                            : "apps.google.sidecarSignInNote",
                        )}
                      </p>
                    ) : null}
                  </li>
                )
              })}
            </ul>
          )}
          {googleAction !== null &&
          data.servers.some((server) => GOOGLE_SIDECAR_NAMES.has(server.name)) ? (
            <button
              type="button"
              data-testid="connectors-google-retry"
              aria-disabled={googleStatus === "loading" || undefined}
              onClick={retryGoogle}
              className="btn btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t(googleAction === "refresh"
                ? "settings.connectorsGoogleRefresh"
                : "settings.connectorsGoogleRetry")}
            </button>
          ) : null}
          <p className="text-sm">
            <Link
              to="/apps"
              className="inline-flex min-h-11 items-center underline-offset-2 hover:underline lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("settings.connectorsOpenApps")}
            </Link>
          </p>
        </>
      ) : null}
    </div>
  )
}
