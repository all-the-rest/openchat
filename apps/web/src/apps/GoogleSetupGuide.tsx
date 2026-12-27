import { useEffect, useRef, useState } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"

const MIN_SEAT = 64
const MAX_SEAT = 760
const GLYPH_ADVANCE = 9.5
const STEP_INDENT = 20
const TOP_INSET = 8
const RIGHT_INSET = 8
const HEADING_LINE = 17

export type GoogleSetupGuideCopy = {
  bodyText: string
  headingText: string
  stepProjectText: string
  stepConsentText: string
  stepClientText: string
  stepEnvText: string
}

/**
 * Conservative copy height mirrored by `host_seat` in `google_setup_guide.rs`.
 * Above the safe cap, the accessible DOM copy stays visible and Rune is omitted.
 */
export function googleSetupGuideSeat(
  copy: GoogleSetupGuideCopy,
  wrapperWidth: number,
): number | null {
  if (!Number.isFinite(wrapperWidth) || wrapperWidth <= 0) return null
  const textWidth = Math.max(GLYPH_ADVANCE, wrapperWidth - RIGHT_INSET)
  const columns = (available: number) => Math.max(1, Math.floor(available / GLYPH_ADVANCE))
  const lines = (text: string, available: number) =>
    Math.max(1, Math.ceil([...text].length / columns(available)))
  const steps = [
    copy.stepProjectText,
    copy.stepConsentText,
    copy.stepClientText,
    copy.stepEnvText,
  ]
  const required =
    TOP_INSET +
    lines(copy.bodyText, textWidth) * 20 +
    8 +
    lines(copy.headingText, textWidth) * HEADING_LINE +
    4 +
    steps.reduce(
      (height, step) =>
        height +
        lines(step, Math.max(GLYPH_ADVANCE, textWidth - STEP_INDENT)) * 20,
      6,
    )
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

export function GoogleSetupGuide() {
  const t = useT()
  const [copyWidth, setCopyWidth] = useState<number | null>(null)
  const copyRef = useRef<HTMLDivElement>(null)
  const origin = typeof window === "undefined" ? "" : window.location.origin
  const copy: GoogleSetupGuideCopy = {
    bodyText: t("apps.google.notConfiguredBody"),
    headingText: t("apps.google.setupHeading"),
    stepProjectText: t("apps.google.setupStepProject"),
    stepConsentText: t("apps.google.setupStepConsent"),
    stepClientText: t("apps.google.setupStepClient", { origin }),
    stepEnvText: t("apps.google.setupStepEnv", { origin }),
  }
  const seat = copyWidth === null ? null : googleSetupGuideSeat(copy, copyWidth)

  useEffect(() => {
    const node = copyRef.current
    if (node === null) return
    let active = true
    const measure = () => {
      if (!active) return
      const width = node.clientWidth
      setCopyWidth(width > 0 ? width : null)
    }
    measure()
    const observer =
      typeof ResizeObserver === "undefined" ? null : new ResizeObserver(measure)
    observer?.observe(node)
    window.addEventListener("resize", measure)
    return () => {
      active = false
      observer?.disconnect()
      window.removeEventListener("resize", measure)
    }
  }, [])

  return (
    <div
      ref={copyRef}
      data-testid="apps-google-setup-copy"
      className={
        seat === null
          ? "flex flex-col gap-2 pt-2 pr-2"
          : "relative flex flex-col gap-2 pt-2 pr-2"
      }
      style={seat === null ? undefined : { height: `${seat}px` }}
    >
      <p className="text-sm text-muted">{copy.bodyText}</p>
      <div className="flex flex-col gap-1">
        <h3 className="text-xs font-semibold">{copy.headingText}</h3>
        <ol className="flex list-decimal flex-col gap-0.5 pl-5 text-sm text-muted break-words">
          <li>{copy.stepProjectText}</li>
          <li>{copy.stepConsentText}</li>
          <li>{copy.stepClientText}</li>
          <li>{copy.stepEnvText}</li>
        </ol>
      </div>
      {seat === null ? null : (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <RuneSurface
            island="openchat-google-setup-guide"
            props={{ ...copy, seat }}
            className="h-full w-full"
          />
        </div>
      )}
    </div>
  )
}
