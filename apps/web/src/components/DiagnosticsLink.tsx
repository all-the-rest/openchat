import type { CSSProperties } from "react"
import { Link } from "react-router-dom"
import { useT } from "../i18n/provider"
import { useMediaQuery } from "../lib/useMediaQuery"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Exact island canvas height in points: 32 pt fine pointer (daisyUI `btn-sm`
 * `--size` = 2rem) and 44 pt coarse pointer (`pointer-coarse:min-h-11`).
 * The island contract accepts 20..=80 pt.
 */
export function diagnosticsLinkSeat(coarse: boolean): number {
  return coarse ? 44 : 32
}

/**
 * Secondary "Diagnostics" link beside a Retry button (#219). It is a normal
 * push, not a replace, so history is preserved and Back returns to the failed
 * route; the settings index owns the server-status surface.
 *
 * The React label stays visible as the fallback under the opaque Rune canvas
 * and is the sole accessible name; `openchat-diagnostics-link` paints the
 * centered visual label inside an `aria-hidden` overlay (#165, #261).
 */
export function DiagnosticsLink({ className = "" }: { className?: string }) {
  const t = useT()
  const labelText = t("diagnostics.open")
  const seat = diagnosticsLinkSeat(useMediaQuery("(pointer: coarse)"))
  const seatStyle = { "--diagnostics-link-seat": `${seat}px` } as CSSProperties
  return (
    <Link
      to="/settings"
      data-testid="diagnostics-link"
      className={`btn btn-ghost btn-sm relative pointer-coarse:min-h-11 ${className}`.trim()}
    >
      {labelText}
      <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={seatStyle}>
        <RuneSurface
          island="openchat-diagnostics-link"
          props={{ labelText, seat }}
          className="h-full w-full"
        />
      </span>
    </Link>
  )
}
