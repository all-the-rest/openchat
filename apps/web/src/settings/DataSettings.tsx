import { useT } from "../i18n/provider"
import { DataDeletionSection } from "./DataDeletionSection"
import { useHeadingFocus } from "./useSettleFocus"
import { useDataSettings } from "./useDataSettings"

/**
 * Data sub-view (#78): Markdown export over the surfaces that already exist.
 * The export state and actions live in `useDataSettings`; this view renders
 * them. The destructive delete-all section (#109) is a separate component
 * below; there is still no storage-location signal in the API.
 * Focus lifecycle (a11y fix round): an export parks focus on the
 * always-mounted status region while busy (button labels stay unchanged,
 * `aria-busy` carries the state) and settles displaced-only back to the
 * re-enabled invoker; Retry follows the same park/settle pattern.
 */
export function DataSettings() {
  const t = useT()
  const headingRef = useHeadingFocus()
  const {
    status,
    sessions,
    busyID,
    exportAllBusy,
    failed,
    done,
    announcement,
    statusProps,
    titleOf,
    retry,
    exportSession,
    exportAll,
  } = useDataSettings()
  const busy = busyID !== null || exportAllBusy

  return (
    <div className="flex flex-col gap-6" data-testid="settings-data">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("settings.navData")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.dataDescription")}</p>
      </div>

      <p
        {...statusProps}
        role={failed ? "alert" : "status"}
        aria-live={failed ? undefined : "polite"}
        data-testid="data-status"
        className={`min-h-5 text-sm outline-none ${failed ? "text-error" : done ? "text-success" : "text-muted"}`}
      >
        {announcement}
      </p>

      {status === "loading" ? (
        <p className="flex items-center gap-2 text-sm text-muted" role="status">
          <span className="loading loading-spinner loading-sm" aria-hidden="true" />
          {t("settings.loading")}
        </p>
      ) : status === "error" ? (
        <div>
          <p role="alert" className="text-sm text-error">
            {t("settings.dataLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="data-retry"
            onClick={() => retry(() => headingRef.current)}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : sessions.length === 0 ? (
        <p className="text-sm text-muted">{t("settings.dataEmpty")}</p>
      ) : (
        <>
          <div>
            <button
              type="button"
              data-testid="data-export-all"
              disabled={busy}
              aria-busy={exportAllBusy}
              onClick={() => void exportAll()}
              className="btn btn-primary btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("settings.dataExportAll")}
            </button>
          </div>

          <ul className="flex flex-col gap-2">
            {sessions.map((session) => (
              <li
                key={session.id}
                data-testid="data-session-row"
                data-session-id={session.id}
                className="flex items-center justify-between gap-3 rounded-card border border-subtle bg-surface px-3 py-2"
              >
                <span className="min-w-0 truncate text-sm">{titleOf(session)}</span>
                <button
                  type="button"
                  data-testid="data-export-session"
                  data-session-id={session.id}
                  aria-label={`${t("chat.download")}: ${titleOf(session)}`}
                  disabled={busy}
                  aria-busy={busyID === session.id}
                  onClick={() => void exportSession(session)}
                  className="btn btn-ghost btn-sm min-h-11 shrink-0 lg:min-h-0 lg:pointer-coarse:min-h-11"
                >
                  {t("chat.download")}
                </button>
              </li>
            ))}
          </ul>
        </>
      )}

      <p className="text-xs text-muted">{t("settings.dataNote")}</p>
      <DataDeletionSection />
    </div>
  )
}
