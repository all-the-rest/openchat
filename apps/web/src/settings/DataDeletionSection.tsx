import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { useDataDeletion } from "./useDataDeletion"

// Narrowest 254 pt copy column: 320 px viewport − 32 pt `SettingsLayout` `px-4`
// − 2 pt `border-error/40` − 32 pt section `p-4`. Mirrored in
// `data_deletion_copy.rs`: 16 title columns = 15.9 pt/col (> 13.5 pt em at
// 18 px `text-lg`), 18 body columns = 14.1 pt/col (> 10.5 pt em at 14 px).
const TITLE_COLUMNS = 16
const BODY_COLUMNS = 18
const TITLE_LINE = 28 // --text-lg--line-height: 1.75rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const WARNING_MARGIN = 4 // mt-1
const REMINDER_MARGIN = 8 // mt-2
export const DATA_DELETION_COPY_MIN_SEAT = 60
export const DATA_DELETION_COPY_MAX_SEAT = 600

/** Exact canvas height mirrored by `host_seat` in `data_deletion_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function dataDeletionCopySeat(titleText: string, warningText: string, reminderText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = TITLE_LINE * lines(titleText, TITLE_COLUMNS) + WARNING_MARGIN + BODY_LINE * lines(warningText, BODY_COLUMNS) + REMINDER_MARGIN + BODY_LINE * lines(reminderText, BODY_COLUMNS)
  return required > DATA_DELETION_COPY_MAX_SEAT ? null : Math.max(DATA_DELETION_COPY_MIN_SEAT, required)
}

/**
 * Destructive section of `/settings/data` (#109). The state and the BFF call
 * live in `useDataDeletion`; this view only renders them. The exact
 * confirmation token is a contract constant rendered through a message
 * variable, never a literal UI string. Only the static h3 + warning +
 * reminder copy is painted by the `openchat-data-deletion-copy` Rune island
 * when it fits the capped canvas; the section frame, export links, confirm
 * form, status live region, reload button and all i18n stay host DOM.
 */
export function DataDeletionSection() {
  const t = useT()
  const { token, value, setValue, phase, pending, message, run } = useDataDeletion()
  const titleText = t("settings.dataDeleteTitle")
  const warningText = t("settings.dataDeleteWarning")
  const reminderText = t("settings.dataDeleteReminder")
  const seat = dataDeletionCopySeat(titleText, warningText, reminderText)

  return (
    <section
      data-testid="data-delete-section"
      className="rounded-card border border-error/40 bg-surface p-4"
    >
      <div
        className={seat === null ? undefined : "relative"}
        style={seat === null ? undefined : { height: `${seat}px` }}
      >
        <h3 className="text-lg font-semibold outline-none">{titleText}</h3>
        <p className="mt-1 text-sm text-error">{warningText}</p>
        <p className="mt-2 text-sm text-muted">{reminderText}</p>
        {seat === null ? null : (
          <div aria-hidden="true" className="pointer-events-none absolute inset-0">
            <RuneSurface
              island="openchat-data-deletion-copy"
              props={{ titleText, warningText, reminderText, seat }}
              className="h-full w-full"
            />
          </div>
        )}
      </div>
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
