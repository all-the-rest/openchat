import { RuneSurface } from "../rune/RuneSurface"
import { patternSummary } from "../settings/ruleDraft"
import { useRules } from "../settings/useRules"

/**
 * Development parity route for the Rune rules list (#165). The state and the
 * CRUD round-trips stay in React (`useRules`); the island renders the list,
 * the inline delete confirmation and the status notes, and reports intents
 * back. The add/edit form stays React-owned for now, so `/settings/agents`
 * keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneRulesPage() {
  const r = useRules()

  return (
    <div data-testid="rune-rules" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-rules"
          className="h-[1000px] w-full"
          props={{
            unsupported: r.unsupported,
            loadFailed: r.loadFailed,
            loaded: r.rules !== null,
            rules: (r.rules ?? []).map((rule) => ({
              id: rule.id,
              summary: patternSummary(rule),
              mode: rule.mode,
              note: rule.note ?? "",
            })),
            confirmDeleteId: r.confirmDeleteID ?? "",
            busy: r.busy,
            deleteFailed: r.deleteFailed,
            savedStale: r.savedStale,
            retryAfter: r.retryAfter ?? 0,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; id?: unknown }
            if (change.action === "retry") {
              void r.reload()
            } else if (change.action === "request-delete" && typeof change.id === "string") {
              r.requestDelete(change.id)
            } else if (change.action === "confirm-delete" && typeof change.id === "string") {
              void r.remove(change.id)
            } else if (change.action === "cancel-delete") {
              r.cancelDelete()
            }
          }}
        />
      </div>
    </div>
  )
}
