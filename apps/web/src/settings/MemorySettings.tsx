import { useId } from "react"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"
import { useMemorySettings } from "./useMemorySettings"

/**
 * Shared-memory master switch (#74) in Personalization. It is a real BFF
 * setting stored beside the fact store: off hides shared facts from agents
 * (the injected index and the agent's find/get reads), while the agent's own
 * notes stay available and the owner archive keeps showing every row. The
 * copy states the honesty rule: toggling never rewrites facts already saved,
 * and own notes are removed by deleting the agent or all data, not by this
 * switch. The state and the BFF round-trip live in `useMemorySettings`.
 */
export function MemorySettings() {
  const t = useT()
  const fieldID = useId()
  const { status, value, busy, saveFailed, announcement, retry, toggleShared } =
    useMemorySettings()

  return (
    <div data-testid="memory-settings" className="mt-6">
      <h4 className="text-sm font-medium">{t("settings.memoryHeading")}</h4>
      <p className="mt-1 text-xs text-muted">{t("settings.memoryDescription")}</p>
      <p
        role="status"
        aria-live="polite"
        data-testid="memory-settings-status"
        className="min-h-5 text-sm outline-none"
      >
        {announcement}
      </p>

      {status === "loading" ? (
        <p className="text-sm text-muted">{t("settings.loading")}</p>
      ) : status === "unsupported" ? (
        <p data-testid="memory-settings-unsupported" className="text-sm text-muted">
          {t("settings.memoryUnsupported")}
        </p>
      ) : status === "error" ? (
        <div>
          <p role="alert" className="text-sm text-error">
            {t("settings.memoryLoadFailed")}
          </p>
          <button
            type="button"
            data-testid="memory-settings-retry"
            onClick={retry}
            className="btn btn-sm mt-2 min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("approvals.retry")}
          </button>
        </div>
      ) : (
        <>
          <div className="mt-2 flex items-center gap-3">
            <input
              id={`${fieldID}-shared`}
              data-testid="memory-settings-shared"
              type="checkbox"
              className="toggle"
              checked={value.sharedMemory}
              disabled={busy}
              onChange={(event) => void toggleShared(event.target.checked)}
            />
            <label htmlFor={`${fieldID}-shared`} className="text-sm">
              {t("settings.memorySharedLabel")}
            </label>
          </div>
          {saveFailed ? (
            <p role="alert" className="mt-1 text-xs text-error">
              {t("settings.memorySaveFailed")}
            </p>
          ) : null}
          <p className="mt-2 text-xs text-muted">{t("settings.memorySharedHint")}</p>
        </>
      )}

      <p className="mt-2 text-sm">
        <Link to="/memory" data-testid="memory-settings-archive" className="underline">
          {t("settings.memoryArchiveLink")}
        </Link>
      </p>
    </div>
  )
}
