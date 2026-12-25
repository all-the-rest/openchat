import type { InfoResponse } from "@openchat/contracts"
import { useEffect, useState, type CSSProperties, type RefObject } from "react"
import { api } from "../api/client"
import { FallbackSettings } from "../components/FallbackSettings"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { useHeadingFocus } from "./useSettleFocus"

const ROW = "flex items-center justify-between gap-4 border-b border-subtle py-2 text-sm"
const HEADING = "text-sm font-semibold text-secondary"

/**
 * Exact `<dl>` height in points for the four `ServerStatus` rows, mirrored by
 * `SEAT`/`MIN_SEAT`/`MAX_SEAT` in `apps/web-rune/src/server_status_rows.rs`.
 * Each row is `py-2` (8 + 8) + `text-sm` line-height (20) + `border-b` (1) =
 * 37 pt, so four rows are 148 pt. The host's `mt-2` (8 pt) margin sits outside
 * the `<dl>` box above the island overlay.
 */
export const SERVER_STATUS_ROWS_SEAT = 148

/** Read-only status of the host behind the BFF; never a live control. */
function ServerStatus({
  info,
  headingRef,
}: {
  info: InfoResponse | null
  headingRef: RefObject<HTMLHeadingElement | null>
}) {
  const t = useT()
  if (info === null) {
    return (
      <section aria-label={t("settings.serverStatus")} data-testid="server-status">
        <h2 ref={headingRef} tabIndex={-1} className={`${HEADING} outline-none`}>
          {t("settings.serverStatus")}
        </h2>
        <p className="mt-2 text-sm text-error">{t("settings.loadFailed")}</p>
      </section>
    )
  }
  const availability = (enabled: boolean) =>
    t(enabled ? "settings.available" : "settings.unavailable")
  const seatStyle = { "--server-status-rows-seat": `${SERVER_STATUS_ROWS_SEAT}px` } as CSSProperties
  const rowsProps = {
    versionText: info.server?.version ?? t("settings.unavailable"),
    hostText: t(info.host.reachable ? "settings.hostReachable" : "settings.hostUnreachable"),
    dictationText: availability(info.dictation.enabled),
    documentsText: availability(info.artifacts.available),
    seat: SERVER_STATUS_ROWS_SEAT,
  }

  return (
    <section aria-label={t("settings.serverStatus")} data-testid="server-status">
      <h2 ref={headingRef} tabIndex={-1} className={`${HEADING} outline-none`}>
        {t("settings.serverStatus")}
      </h2>
      <dl className="relative mt-2" style={seatStyle}>
        <div className={ROW}>
          <dt>{t("settings.version")}</dt>
          <dd data-testid="status-version">{rowsProps.versionText}</dd>
        </div>
        <div className={ROW}>
          <dt>{t("settings.hostReachable")}</dt>
          <dd data-testid="status-host">{rowsProps.hostText}</dd>
        </div>
        <div className={ROW}>
          <dt>{t("settings.dictation")}</dt>
          <dd data-testid="status-dictation">{rowsProps.dictationText}</dd>
        </div>
        <div className={ROW}>
          <dt>{t("settings.documents")}</dt>
          <dd data-testid="status-documents">{rowsProps.documentsText}</dd>
        </div>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <RuneSurface
            island="openchat-server-status-rows"
            props={rowsProps}
            className="h-[var(--server-status-rows-seat)] w-full"
          />
        </div>
      </dl>
    </section>
  )
}

/**
 * Settings overview (#78): the read-only server status and the enforced
 * model-fallback policy stay on the index; every configurable section moved
 * to its own sub-view under `SettingsLayout`.
 */
export function SettingsIndex() {
  // Overview arrival focus (#78 mini round): the server-status h2 takes
  // focus on mount, so arriving via the mobile "Back to settings" link
  // (which unmounts with the sub-view) never drops focus to <body>.
  const headingRef = useHeadingFocus()
  const [info, setInfo] = useState<InfoResponse | null>(null)

  useEffect(() => {
    let active = true
    void api.info().then(
      (value) => {
        if (active) setInfo(value)
      },
      () => {
        if (active) setInfo(null)
      },
    )
    return () => {
      active = false
    }
  }, [])

  return (
    <div className="flex flex-col gap-8">
      <ServerStatus info={info} headingRef={headingRef} />
      <FallbackSettings />
    </div>
  )
}
