import { useT } from "../i18n/provider"
import { useDataDeletion } from "./useDataDeletion"

/**
 * Destructive section of `/settings/data` (#109). The state and the BFF call
 * live in `useDataDeletion`; this view only renders them. The exact
 * confirmation token is a contract constant rendered through a message
 * variable, never a literal UI string.
 */
export function DataDeletionSection() {
  const t = useT()
  const { token, value, setValue, phase, pending, message, run } = useDataDeletion()

  return (
    <section
      data-testid="data-delete-section"
      className="rounded-card border border-error/40 bg-surface p-4"
    >
      <h3 className="text-lg font-semibold outline-none">{t("settings.dataDeleteTitle")}</h3>
      <p className="mt-1 text-sm text-error">{t("settings.dataDeleteWarning")}</p>
      <p className="mt-2 text-sm text-muted">{t("settings.dataDeleteReminder")}</p>
      <div className="mt-2 flex flex-wrap gap-3">
        <a
          href="/api/memory/export"
          download
          data-testid="data-delete-memory-link"
          className="link min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteMemoryLink")}
        </a>
        <a
          href="/library"
          data-testid="data-delete-artifacts-link"
          className="link min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteArtifactsLink")}
        </a>
      </div>

      <div className="mt-4 flex flex-col gap-2">
        <label htmlFor="data-delete-confirm" className="text-sm">
          {t("settings.dataDeleteLabel", { token })}
        </label>
        <input
          id="data-delete-confirm"
          data-testid="data-delete-confirm"
          type="text"
          value={value}
          disabled={pending}
          placeholder={t("settings.dataDeletePlaceholder")}
          onChange={(event) => setValue(event.target.value)}
          className="input input-bordered min-h-11 w-full max-w-xs"
        />
        <button
          type="button"
          data-testid="data-delete-button"
          disabled={value !== token || pending}
          aria-busy={pending}
          onClick={() => void run()}
          className="btn btn-error btn-sm w-fit min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteButton")}
        </button>
      </div>

      <p
        data-testid="data-delete-status"
        role={phase === "error" || phase === "partial" ? "alert" : "status"}
        aria-live={phase === "error" || phase === "partial" ? undefined : "polite"}
        className={`min-h-5 mt-2 text-sm outline-none ${phase === "error" || phase === "partial" ? "text-error" : phase === "success" ? "text-success" : "text-muted"}`}
      >
        {message}
      </p>
      {phase === "success" && (
        <button
          type="button"
          data-testid="data-delete-reload"
          onClick={() => window.location.reload()}
          className="btn btn-outline btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
        >
          {t("settings.dataDeleteReload")}
        </button>
      )}
    </section>
  )
}
