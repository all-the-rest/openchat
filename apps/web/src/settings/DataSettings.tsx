import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { DataDeletionSection } from "./DataDeletionSection"
import { useHeadingFocus } from "./useSettleFocus"
import { useDataSettings } from "./useDataSettings"

// Narrowest 288 pt settings column: 320 px viewport − 32 pt `SettingsLayout`
// `px-4`. Mirrored in `data_settings_header_copy.rs`: 14 heading columns =
// 20.57 pt/col (> one full-width 20 pt em at 20 px `text-xl font-semibold`), 20
// description columns = 14.40 pt/col (> one full-width 14 pt em at 14 px `text-sm`).
const HEADING_COLUMNS = 14
const DESCRIPTION_COLUMNS = 20
const HEADING_LINE = 30 // --text-xl--line-height: 1.875rem
const DESCRIPTION_LINE = 20 // --text-sm--line-height: 1.25rem
const DESCRIPTION_MARGIN = 4 // mt-1
export const DATA_SETTINGS_HEADER_COPY_MIN_SEAT = 54
export const DATA_SETTINGS_HEADER_COPY_MAX_SEAT = 240

/** Exact canvas height mirrored by `host_seat` in `data_settings_header_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function dataSettingsHeaderCopySeat(headingText: string, descriptionText: string): number | null {
  const lines = (text: string, cols: number) => Math.max(1, Math.ceil([...text].length / cols))
  const required = HEADING_LINE * lines(headingText, HEADING_COLUMNS) + DESCRIPTION_MARGIN + DESCRIPTION_LINE * lines(descriptionText, DESCRIPTION_COLUMNS)
  return required > DATA_SETTINGS_HEADER_COPY_MAX_SEAT ? null : Math.max(DATA_SETTINGS_HEADER_COPY_MIN_SEAT, required)
}

// Narrowest 288 pt settings column, mirrored in `data_settings_note_copy.rs`:
// 22 conservative code-point columns = 13.09 pt/col ≥ one full-width 13 px
// glyph advance for `text-xs` (not the earlier 28-column W12 number).
const NOTE_COLUMNS = 22
const NOTE_LINE = 17 // --text-xs--line-height: 1.0625rem
export const DATA_SETTINGS_NOTE_COPY_MIN_SEAT = 17
export const DATA_SETTINGS_NOTE_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `data_settings_note_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function dataSettingsNoteCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > DATA_SETTINGS_NOTE_COPY_MAX_SEAT ? null : Math.max(DATA_SETTINGS_NOTE_COPY_MIN_SEAT, required)
}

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
  const headingText = t("settings.navData")
  const descriptionText = t("settings.dataDescription")
  const seat = dataSettingsHeaderCopySeat(headingText, descriptionText)
  const seatStyle = { "--data-settings-header-copy-seat": `${seat ?? 0}px` } as CSSProperties
  const noteText = t("settings.dataNote")
  const noteSeat = dataSettingsNoteCopySeat(noteText)
  const noteSeatStyle = { "--data-settings-note-copy-seat": `${noteSeat ?? 0}px` } as CSSProperties

  return (
    <div className="flex flex-col gap-6" data-testid="settings-data">
      <div
        className={seat === null ? "" : "relative min-h-[var(--data-settings-header-copy-seat)]"}
        style={seatStyle}
      >
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none break-words">
          {headingText}
        </h2>
        <p className="mt-1 text-sm text-muted break-words">{descriptionText}</p>
        {seat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--data-settings-header-copy-seat)]"
          >
            <RuneSurface
              island="openchat-data-settings-header-copy"
              props={{ headingText, descriptionText, seat }}
              className="h-[var(--data-settings-header-copy-seat)] w-full"
            />
          </div>
        )}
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

      <div
        className={noteSeat === null ? "" : "relative min-h-[var(--data-settings-note-copy-seat)]"}
        style={noteSeatStyle}
      >
        <p className="text-xs text-muted break-words">{noteText}</p>
        {noteSeat === null ? null : (
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-[var(--data-settings-note-copy-seat)]"
          >
            <RuneSurface
              island="openchat-data-settings-note-copy"
              props={{ noteText, seat: noteSeat }}
              className="h-[var(--data-settings-note-copy-seat)] w-full"
            />
          </div>
        )}
      </div>
      <DataDeletionSection />
    </div>
  )
}
