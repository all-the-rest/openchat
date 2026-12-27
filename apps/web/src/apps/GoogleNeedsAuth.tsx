import type { ReactNode } from "react"
import { useT } from "../i18n/provider"

export function GoogleNeedsAuth({
  account,
  desktopImportRecovery,
  busy,
  connectingStatus,
  onConnect,
}: {
  account: string | null
  desktopImportRecovery: boolean
  busy: boolean
  connectingStatus: ReactNode
  onConnect(): void
}) {
  const t = useT()
  return (
    <>
      <p className="text-sm text-muted">{t("apps.google.needsAuthBody")}</p>
      {account ? (
        <p className="min-w-0 break-words text-sm">{t("apps.google.account", { account })}</p>
      ) : null}
      {desktopImportRecovery ? (
        <p className="text-sm text-muted">{t("apps.google.desktopImportRecovery")}</p>
      ) : (
        <>
          <p className="text-xs text-muted">{t("apps.google.leavePageNote")}</p>
          {connectingStatus}
          <div>
            <button
              type="button"
              data-testid="apps-google-reconnect"
              onClick={onConnect}
              aria-disabled={busy || undefined}
              className="btn btn-primary btn-sm pointer-coarse:min-h-11 aria-disabled:opacity-60"
            >
              {busy ? t("apps.google.connecting") : t("apps.google.reconnect")}
            </button>
          </div>
        </>
      )}
    </>
  )
}
