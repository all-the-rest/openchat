import type { MouseEvent } from "react"
import { useT } from "../i18n/provider"
import { GoogleSetupGuide } from "./GoogleSetupGuide"

export function GoogleNotConfigured({
  desktopClientMissing,
  busy,
  onRecheck,
}: {
  desktopClientMissing: boolean
  busy: boolean
  onRecheck: (button: HTMLButtonElement) => void
}) {
  const t = useT()
  const checkAgain = (event: MouseEvent<HTMLButtonElement>) => {
    if (!busy) onRecheck(event.currentTarget)
  }
  const button = (
    <button
      type="button"
      data-testid="apps-google-recheck"
      onClick={checkAgain}
      aria-disabled={busy || undefined}
      className="btn btn-sm pointer-coarse:min-h-11 aria-disabled:opacity-60"
    >
      {t("apps.google.recheck")}
    </button>
  )

  return desktopClientMissing ? (
    <div className="flex flex-col items-start gap-2">
      <p className="text-sm text-muted">{t("apps.google.desktopClientMissing")}</p>
      <p className="text-sm text-muted">{t("apps.google.desktopClientMissingAction")}</p>
      {button}
    </div>
  ) : (
    <>
      <GoogleSetupGuide />
      {button}
    </>
  )
}
