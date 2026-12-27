import type { RefObject } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"

export const GOOGLE_CONNECT_HEADER_COPY_MIN_SEAT = 48
export const GOOGLE_CONNECT_HEADER_COPY_MAX_SEAT = 220

/** Conservative line budget mirrored by `google_connect_header_copy.rs`. */
export function googleConnectHeaderCopySeat(titleText: string, descriptionText: string): number | null {
  const lines = (text: string) => Math.max(1, Math.ceil([...text].length / 18))
  const required = 20 * lines(titleText) + 8 + 20 * lines(descriptionText)
  return required > GOOGLE_CONNECT_HEADER_COPY_MAX_SEAT
    ? null
    : Math.max(GOOGLE_CONNECT_HEADER_COPY_MIN_SEAT, required)
}

export function GoogleConnectHeaderCopy({
  headingRef,
}: {
  headingRef: RefObject<HTMLHeadingElement | null>
}) {
  const t = useT()
  const titleText = t("apps.google.title")
  const descriptionText = t("apps.google.description")
  const seat = googleConnectHeaderCopySeat(titleText, descriptionText)

  return (
    <div
      className={seat === null ? "flex flex-col gap-2" : "relative flex flex-col gap-2"}
      style={seat === null ? undefined : { height: `${seat}px` }}
    >
      <h2 id="apps-google-heading" ref={headingRef} tabIndex={-1} className="text-sm font-semibold">
        {titleText}
      </h2>
      <p className="text-sm text-muted">{descriptionText}</p>
      {seat === null ? null : (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <RuneSurface
            island="openchat-google-connect-header-copy"
            props={{ titleText, descriptionText, seat }}
            className="h-full w-full"
          />
        </div>
      )}
    </div>
  )
}
