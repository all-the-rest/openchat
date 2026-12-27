import type { GoogleStatus } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { googleScopeMessageKey } from "./googleScope"

export function GoogleConnected({
  account,
  scopes,
  busy,
  onDisconnect,
}: {
  account: GoogleStatus["account"]
  scopes: GoogleStatus["scopes"]
  busy: boolean
  onDisconnect: (button: HTMLButtonElement) => void
}) {
  const t = useT()

  return (
    <>
      <p className="text-sm">{t("apps.google.connectedBody")}</p>
      {account ? (
        <p className="min-w-0 break-words text-sm">{t("apps.google.account", { account })}</p>
      ) : null}
      {scopes.length > 0 ? (
        <div className="flex flex-col gap-1">
          <h3 className="text-xs font-semibold">{t("apps.google.scopes")}</h3>
          <ul className="flex flex-col gap-0.5">
            {scopes.map((scope) => {
              const key = googleScopeMessageKey(scope)
              return (
                <li key={scope} className="min-w-0 break-words text-xs text-muted">
                  {key ? t(key) : scope}
                </li>
              )
            })}
          </ul>
        </div>
      ) : null}
      <div>
        <button
          type="button"
          data-testid="apps-google-disconnect"
          onClick={(event) => onDisconnect(event.currentTarget)}
          disabled={busy}
          className="btn btn-sm pointer-coarse:min-h-11"
        >
          {t("apps.google.disconnect")}
        </button>
      </div>
    </>
  )
}
