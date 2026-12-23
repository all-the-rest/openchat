import { useDataSettings } from "../settings/useDataSettings"
import { RuneSurface } from "../rune/RuneSurface"

/**
 * Development parity route for the Rune Data sub-view (#165). The export state
 * and actions stay in React (`useDataSettings`); the island renders them and
 * reports intents back. The destructive delete-all section stays React-owned,
 * so `/settings/data` keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneDataPage() {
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

  return (
    <div data-testid="rune-data" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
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
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; session?: unknown }
            if (change.action === "retry") retry()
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
