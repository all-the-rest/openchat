import type { AppsResponse } from "@openchat/contracts"
import { useCallback, useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { api } from "../api/client"
import { useSurfaceOrNull } from "../code/SurfaceProvider"
import { useT } from "../i18n/provider"
import { STATUS_LABEL } from "../search/sources"
import { useHeadingFocus, useSettleFocus } from "./useSettleFocus"

type LoadStatus = "loading" | "ready" | "error"

/**
 * Connectors sub-view (#78): a read-only summary of the workspace's MCP
 * servers (name + host-reported status) reusing the `/apps` read contract.
 * Connect/disconnect and every other mutation stay on `/apps` — this view
 * links there instead of duplicating divergent action logic. The legacy
 * "Open OpenCode settings" entry maps to the Code surface, shown only when
 * `/api/info` reports a configured Code host (the `ADMIN_PROXY` route it
 * subsumed per ADR-0005 does not exist; see doc 42).
 */
export function ConnectorsSettings() {
  const t = useT()
  const surface = useSurfaceOrNull()
  const headingRef = useHeadingFocus()
  const [status, setStatus] = useState<LoadStatus>("loading")
  const [data, setData] = useState<AppsResponse | null>(null)
  const statusMirror = useRef(status)
  statusMirror.current = status
  const { statusProps, park, settle } = useSettleFocus([status])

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
  }

  return (
    <div className="flex flex-col gap-6" data-testid="settings-connectors">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("settings.navConnectors")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.connectorsDescription")}</p>
      </div>

      <p
        {...statusProps}
        role="status"
        aria-live="polite"
        data-testid="connectors-status"
        className="min-h-5 text-sm text-muted outline-none"
      />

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
                const statusKey = STATUS_LABEL[server.status]
                return (
                  <li
                    key={server.name}
                    data-testid="connector-row"
                    className="flex items-center justify-between gap-3 rounded-card border border-subtle bg-surface px-3 py-2"
                  >
                    <span className="min-w-0 truncate text-sm font-medium">
                      {server.title ?? server.name}
                    </span>
                    <span className="badge badge-sm badge-outline">
                      {statusKey ? t(statusKey) : t("settings.connectorsUnknownStatus")}
                    </span>
                  </li>
                )
              })}
            </ul>
          )}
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

      {surface?.configured === true ? (
        <p className="text-sm">
          <Link
            to="/code"
            className="inline-flex min-h-11 items-center underline-offset-2 hover:underline lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("settings.codeSurfaceLink")}
          </Link>
        </p>
      ) : null}
    </div>
  )
}
