import type { CSSProperties } from "react"
import { RuneSurface } from "../rune/RuneSurface"
import { useT } from "../i18n/provider"
import { appsUnavailableCopySeat } from "./appsUnavailableCopy"

/** Host-owned unavailable copy with an optional decorative Rune overlay. */
export function AppsUnavailableNotice() {
  const t = useT()
  const noteText = t("apps.unavailable")
  const noteSeat = appsUnavailableCopySeat(noteText)
  const noteSeatStyle = { "--apps-unavailable-copy-seat": `${noteSeat ?? 0}px` } as CSSProperties

  return (
    <div
      className={noteSeat === null ? "" : "relative min-h-[var(--apps-unavailable-copy-seat)]"}
      style={noteSeatStyle}
    >
      <p className="text-sm text-muted break-words">{noteText}</p>
      {noteSeat === null ? null : (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-[var(--apps-unavailable-copy-seat)]"
        >
          <RuneSurface
            island="openchat-apps-unavailable-copy"
            props={{ noteText, seat: noteSeat }}
            className="h-[var(--apps-unavailable-copy-seat)] w-full"
          />
        </div>
      )}
    </div>
  )
}
