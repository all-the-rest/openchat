import { useEffect } from "react"
import { RuneSurface } from "../rune/RuneSurface"
import { MAX_INSTRUCTIONS_CHARS, useAgentInstructions } from "../settings/useAgentInstructions"

/**
 * Development parity route for the Rune instructions editor (#165). The
 * catalogue, the load, the save round-trip and the focus lifecycle stay in
 * React (`useAgentInstructions`); the island renders the state and reports
 * intents back. `/settings/agents` keeps the React view.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneInstructionsPage() {
  const s = useAgentInstructions()
  const { pendingTextFocus, consumePendingTextFocus } = s

  // The post-save/post-cancel focus restore: back to the text field when the
  // button that held focus was disabled.
  useEffect(() => {
    if (!pendingTextFocus) return
    consumePendingTextFocus()
    document
      .querySelector<HTMLTextAreaElement>('[data-testid="instructions-text"] textarea')
      ?.focus()
  }, [pendingTextFocus, consumePendingTextFocus])

  return (
    <div data-testid="rune-instructions" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-instructions"
          className="h-[900px] w-full"
          props={{
            agents: (s.agents ?? []).map((agent) => ({ id: agent.id, name: agent.name })),
            agentsLoaded: s.agents !== null,
            agentId: s.agentID,
            loaded: s.loaded,
            unsupported: s.unsupported,
            agentsFailed: s.agentsFailed,
            loadFailed: s.loadFailed,
            saveFailed: s.saveFailed,
            retryAfter: s.retryAfter ?? 0,
            saved: s.saved,
            savedStale: s.savedStale,
            busy: s.busy,
            revision: s.revision,
            maxChars: MAX_INSTRUCTIONS_CHARS,
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; value?: unknown }
            if (change.action === "select-agent" && typeof change.value === "string") {
              s.selectAgent(change.value)
            } else if (change.action === "save" && typeof change.value === "string") {
              void s.save(change.value)
            } else if (change.action === "cancel") {
              s.cancel()
            } else if (change.action === "retry") {
              s.retry()
            }
          }}
        />
      </div>
    </div>
  )
}
