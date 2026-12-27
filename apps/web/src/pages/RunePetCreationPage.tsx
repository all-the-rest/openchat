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
          onChange={(event) => {
            const value = event.payload.value
            if (event.action === "start") {
              void c.start()
            } else if (event.action === "open-session" && typeof value === "string") {
              navigate(`/c/${encodeURIComponent(value)}`)
            } else if (event.action === "import") {
              const name = typeof value === "string" ? value : c.name
              c.setName(name)
              void c.runImport(name)
            } else if (event.action === "dismiss") {
              void c.dismiss()
            }
          }}
        />
      </div>
    </div>
  )
}
