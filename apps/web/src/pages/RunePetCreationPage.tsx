import { useNavigate } from "react-router-dom"
import { RuneSurface } from "../rune/RuneSurface"
import { usePetCreation } from "../settings/usePetCreation"

/**
 * Development parity route for the Rune pet creation panel (#165). The
 * pending session, the storage and the start/import/dismiss round-trips stay
 * in React (`usePetCreation`); the island renders the states, keeps the name
 * draft locally and reports intents back. `/settings/pets` stays React-owned.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit.
 */
export function RunePetCreationPage() {
  const navigate = useNavigate()
  const c = usePetCreation()

  return (
    <div data-testid="rune-pet-creation" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-pet-creation"
          className="h-[900px] w-full"
          props={{
            pending: c.pending !== null,
            sessionId: c.pending?.sessionID ?? "",
            starting: c.starting,
            startError: c.startError ?? "",
            importing: c.importing,
            importError: c.importError ?? "",
            imported: c.imported ?? "",
            dismissing: c.dismissing,
            dismissError: c.dismissError ?? "",
            name: c.name,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; value?: unknown }
            if (change.action === "start") {
              void c.start()
            } else if (change.action === "open-session" && typeof change.value === "string") {
              navigate(`/c/${encodeURIComponent(change.value)}`)
            } else if (change.action === "import") {
              const name = typeof change.value === "string" ? change.value : c.name
              c.setName(name)
              void c.runImport(name)
            } else if (change.action === "dismiss") {
              void c.dismiss()
            }
          }}
        />
      </div>
    </div>
  )
}
