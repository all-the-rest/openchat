import { useId, type CSSProperties } from "react"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { useMemorySettings } from "./useMemorySettings"

// Narrowest 288 pt copy column: 320 px viewport − 32 pt `SettingsLayout` `px-4`,
// identical in `RuneAgentsPage.tsx`'s `max-w-[768px] px-4` seat where this
// component also renders. Mirrored in `memory_settings_copy.rs`: 22 heading
// columns = 13.09 pt/col (> 10.5 pt em at 14 px `text-sm font-medium`), 28
// description columns = 10.29 pt/col (> 9.75 pt em at 13 px `text-xs`).
const HEADING_COLUMNS = 22
const DESCRIPTION_COLUMNS = 28
const HEADING_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_LINE = 17 // --text-xs--line-height: 1.0625rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const MEMORY_SETTINGS_COPY_MIN_SEAT = 41
export const MEMORY_SETTINGS_COPY_MAX_SEAT = 220

/** Exact canvas height mirrored by `host_seat` in `memory_settings_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function memorySettingsCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > MEMORY_SETTINGS_COPY_MAX_SEAT ? null : Math.max(MEMORY_SETTINGS_COPY_MIN_SEAT, required)
}

/**
 * Shared-memory master switch (#74) in Personalization. It is a real BFF
 * setting stored beside the fact store: off hides shared facts from agents
 * (the injected index and the agent's find/get reads), while the agent's own
 * notes stay available and the owner archive keeps showing every row. The
 * copy states the honesty rule: toggling never rewrites facts already saved,
 * and own notes are removed by deleting the agent or all data, not by this
 * switch. The state and the BFF round-trip live in `useMemorySettings`. Only
 * the static h4 + p copy is painted by the `openchat-memory-settings-copy`
 * Rune island when it fits the capped canvas; the frame, live status region,
 * BFF states, toggle, hint, archive link and all i18n stay host DOM.
 */
export function MemorySettings() {
  const t = useT()
  const fieldID = useId()
  const { status, value, busy, saveFailed, announcement, retry, toggleShared } =
    useMemorySettings()
  const headingText = t("settings.memoryHeading")
  const descriptionText = t("settings.memoryDescription")
  const seat = memorySettingsCopySeat(headingText, descriptionText)
  const seatStyle = { "--memory-settings-copy-seat": `${seat ?? 0}px` } as CSSProperties

  return (
    <div data-testid="memory-settings" className="mt-6">
      <div
        className={seat === null ? "" : "relative min-h-[var(--memory-settings-copy-seat)]"}
        style={seatStyle}
      >
        <h4 className="text-sm font-medium break-words">{headingText}</h4>
        <p className="mt-1 text-xs text-muted break-words">{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--memory-settings-copy-seat)]"
          >
            <RuneSurface
              island="openchat-memory-settings-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--memory-settings-copy-seat)] w-full"
            />
          </div>
        )}
      </div>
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
