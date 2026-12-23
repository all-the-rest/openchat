import { useDataDeletion } from "../settings/useDataDeletion"
import { useDataSettings } from "../settings/useDataSettings"
import { useNavigate } from "react-router-dom"
import { useT } from "../i18n/provider"
import { useHeadingFocus } from "../settings/useSettleFocus"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Data sub-view (#165). The export state
 * and actions stay in React (`useDataSettings`); the island renders them and
 * reports intents back. The delete-all section is mirrored as intents too,
 * while its BFF call stays in React (`useDataDeletion`); `/settings/data`
 * keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneDataPage() {
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()
  const navigate = useNavigate()
  const {
    status,
    sessions,
    busyID,
    exportAllBusy,
    failed,
    done,
    announcement,
    titleOf,
    retry,
    exportSession,
    exportAll,
  } = useDataSettings()
  const { token, phase, pending, message, run } = useDataDeletion()

  return (
    <div data-testid="rune-data" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("settings.navData")}
      </h2>
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-data"
          className="h-[1400px] w-full"
          props={{
            status,
            sessions: sessions.map((session) => ({
              id: session.id,
              title: titleOf(session),
            })),
            busyID: busyID ?? "",
            exportAllBusy,
            failed,
            done,
            announcement,
            deleteToken: token,
            deletePending: pending,
            deletePhase: phase,
            deleteMessage: message,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as {
              action?: unknown
              session?: unknown
              token?: unknown
            }
            if (change.action === "delete" && typeof change.token === "string") {
              void run(change.token)
            } else if (change.action === "open-memory-export") {
              window.location.assign("/api/memory/export")
            } else if (change.action === "open-library") {
              void navigate("/library")
            } else if (change.action === "reload") {
              window.location.reload()
            } else if (change.action === "retry") retry()
            else if (change.action === "export-all") void exportAll()
            else if (change.action === "export-session" && typeof change.session === "string") {
              const session = sessions.find((entry) => entry.id === change.session)
              if (session) void exportSession(session)
            }
          }}
        />
      </div>
    </div>
  )
}
