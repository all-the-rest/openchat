import type { ErrorPart } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * A failed part as the Rune island `openchat-error-card` (#165, #261). The
 * host keeps the i18n catalogue: the title, the message (with its unknown
 * fallback), the formatted code line and the retry hint go in as strings.
 *
 * The canvas cannot size itself to its content, so the seat is explicit: 160px
 * holds a few message lines plus the code and retry lines; a longer error
 * scrolls inside the card.
 */
export function ErrorCard({ part }: { part: ErrorPart }) {
  const t = useT()

  return (
    <RuneSurface
      island="openchat-error-card"
      props={{
        title: t("render.error"),
        message: part.message || t("render.errorUnknown"),
        codeText: part.code ? t("render.errorCode", { code: part.code }) : null,
        retryableText: part.retryable ? t("render.retryable") : null,
      }}
      className="h-40 w-full"
    />
  )
}
