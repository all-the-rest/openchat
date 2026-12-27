import { RuneSurface } from "../rune/RuneSurface"
import { useRules } from "../settings/useRules"

/**
 * Development parity route for the Rune rule form (#165). The draft and the
 * CRUD round-trips stay in React (`useRules`); the island edits the fields
 * locally (Rune's text input has no per-keystroke callback) and reports the
 * whole draft on save, which the host applies before validating. The modes
 * are chips because Rune has no select widget.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower fields.
 */
export function RuneRuleFormPage() {
  const r = useRules()

  return (
    <div data-testid="rune-rule-form" className="flex min-h-0 flex-1 flex-col overflow-y-auto">
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-rule-form"
          className="h-[1000px] w-full"
          props={{
            tool: r.draft.tool,
            server: r.draft.server,
            resource: r.draft.resource,
            mode: r.draft.mode,
            note: r.draft.note,
            busy: r.busy,
            revision: r.draftRevision,
            editing: r.editingID !== null,
            fieldErrorField: r.fieldError?.field ?? "",
            fieldErrorKey: r.fieldError?.key ?? "",
            saveFailed: r.saveFailed,
            retryAfter: r.retryAfter ?? 0,
          }}
          onChange={(event) => {
            const payload = event.payload
            if (event.action === "mode" && typeof payload.mode === "string") {
              const mode = payload.mode
              if (["ask", "auto", "explicit-only", "handoff"].includes(mode)) {
                r.changeDraft({ ...r.draft, mode: mode as typeof r.draft.mode })
              }
            } else if (event.action === "save") {
              const raw =
                typeof payload.draft === "object" && payload.draft !== null && !Array.isArray(payload.draft)
                  ? (payload.draft as Record<string, unknown>)
                  : {}
              const draft = {
                tool: typeof raw.tool === "string" ? raw.tool : "",
                server: typeof raw.server === "string" ? raw.server : "",
                resource: typeof raw.resource === "string" ? raw.resource : "",
                mode:
                  typeof raw.mode === "string" &&
                  ["ask", "auto", "explicit-only", "handoff"].includes(raw.mode)
                    ? (raw.mode as typeof r.draft.mode)
                    : r.draft.mode,
                note: typeof raw.note === "string" ? raw.note : "",
              }
              r.changeDraft(draft)
              void r.save(draft)
            } else if (event.action === "cancel") {
              r.cancelEdit()
            }
          }}
        />
      </div>
    </div>
  )
}
