import { Link, useParams } from "react-router-dom"
import { useT } from "../i18n/provider"
import { ChatPage } from "../pages/ChatPage"
import { CompanionHeader } from "./CompanionHeader"
import { useCompanions } from "./useCompanions"

/**
 * `/agent/:companionId` resolves the BFF record first, then reuses the chat
 * experience for the Companion's long-lived session. A missing or failed
 * record gets an honest state — never a fabricated conversation.
 */
export function CompanionPage() {
  const t = useT()
  const { companionId = "" } = useParams()
  const { companions, loading, failed, reload } = useCompanions()

  if (loading) {
    return (
      <div role="status" data-testid="companion-page-loading" className="flex min-h-0 flex-1 items-center justify-center gap-3">
        <span className="loading loading-spinner loading-md" aria-hidden="true" />
        <span className="text-sm text-muted">{t("companion.page.loading")}</span>
      </div>
    )
  }

  if (failed) {
    return (
      <div role="alert" data-testid="companion-page-failed" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <p className="text-sm text-error">{t("companion.page.loadFailed")}</p>
        <button
          type="button"
          onClick={() => void reload()}
          className="btn btn-primary btn-sm pointer-coarse:min-h-11"
        >
          {t("companion.entry.retry")}
        </button>
      </div>
    )
  }

  const companion = companions.find((entry) => entry.id === companionId)
  if (!companion) {
    return (
      <div data-testid="companion-page-missing" className="flex min-h-0 flex-1 flex-col items-center justify-center gap-3 p-6 text-center">
        <h1 className="text-xl font-semibold">{t("companion.page.notFound")}</h1>
        <p className="text-sm text-muted">{t("companion.page.notFoundBody")}</p>
        <Link to="/" className="btn btn-primary btn-sm pointer-coarse:min-h-11">
          {t("companion.page.backHome")}
        </Link>
      </div>
    )
  }

  // Externally managed: the host session menu must not act on the Companion's
  // session behind the BFF record. Lifecycle lives in CompanionProfile, which
  // the header cluster opens.
  return (
    <ChatPage
      sessionID={companion.sessionID}
      sessionActions="companion"
      header={<CompanionHeader companion={companion} />}
    />
  )
}
