import { useNavigate } from "react-router-dom"
import { RuneSurface } from "../rune/RuneSurface"
import { useMemorySettings } from "../settings/useMemorySettings"

/**
 * Development parity route for the Rune shared-memory switch (#165). The BFF
 * round-trip stays in React (`useMemorySettings`); the island renders the
 * state and reports intents back. `/settings/agents` keeps the React view.
 */
export function RuneMemoryPage() {
  const navigate = useNavigate()
  const s = useMemorySettings()

  return (
    <div data-testid="rune-memory" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-memory"
          className="h-[700px] w-full"
          props={{
            status: s.status,
            shared: s.value.sharedMemory,
            busy: s.busy,
            saveFailed: s.saveFailed,
            announcement: s.announcement,
          }}
          onChange={(event) => {
            const value = event.payload.value
            if (event.action === "toggle-shared" && typeof value === "string") {
              void s.toggleShared(value === "true")
            } else if (event.action === "retry") {
              s.retry()
            } else if (event.action === "open-archive") {
              void navigate("/memory")
            }
          }}
        />
      </div>
    </div>
  )
}
