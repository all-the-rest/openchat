import { useEffect, useState } from "react"
import { useT } from "../i18n/provider"

/** A local editor draft, never a promise that a request was not accepted. */
export function LocalDraftNotice({ text, offline, savedLocally, onDiscard }: {
  text: string
  offline: boolean
  savedLocally: boolean
  onDiscard: () => boolean
}) {
  const t = useT()
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [text])
  return <div className="px-2 pt-1.5 text-xs text-muted" data-testid="local-draft-notice">
    {!offline ? <p role="status">{t("offline.draftPending")}
      {!savedLocally ? <span> {t("offline.draftStorageWarning")}</span> : null}
    </p> : null}
    <button type="button" className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
      onClick={() => setFailed(!onDiscard())}>{t("offline.draftDiscard")}</button>
    {failed ? <p role="alert" className="text-error">{t("offline.draftDiscardFailed")}</p> : null}
  </div>
}
