import { useEffect, useId, useRef, useState } from "react"
import { useT } from "../i18n/provider"
import { AgentSelect, EffortSelect } from "./CompletionPicker"
import { effectiveModel, useCompletionOrNull } from "./completion"
import { ModelSelect } from "./ModelPicker"
import { SessionCapabilityPicker } from "./SessionCapabilityPicker"

/**
 * The next turn's model, agent and effort beside the draft (#211). The header
 * used to host these pickers, which meant leaving the draft (and, on narrow
 * widths, opening a header overflow) to change them. The trigger summarises
 * the current choice; the panel reuses the existing pickers. Selecting only
 * writes the completion state, so it can never submit the draft.
 */
export function ComposerOptions({ sessionID, running = false }: { sessionID?: string; running?: boolean } = {}) {
  const t = useT()
  const completion = useCompletionOrNull()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelID = useId()

  useEffect(() => {
    if (!open) return
    // The panel opens above the field and holds native selects plus the model
    // menu; focus moves in so keyboard users reach them without tabbing
    // through the draft first.
    panelRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      // The model menu handles its own Escape first.
      if (event.key !== "Escape" || event.defaultPrevented) return
      event.preventDefault()
      setOpen(false)
      triggerRef.current?.focus()
    }
    document.addEventListener("pointerdown", onPointerDown)
    document.addEventListener("keydown", onKeyDown)
    return () => {
      document.removeEventListener("pointerdown", onPointerDown)
      document.removeEventListener("keydown", onKeyDown)
    }
  }, [open])

  if (!completion?.loaded) return null
  // Model and agent selectors keep their old guards. An existing chat can
  // inspect its session capability preferences even when neither is offered.
  const hasModels = !!completion?.loaded && (completion.models.length > 0 || completion.favorites.length > 0)
  const hasAgents = !!completion?.loaded && completion.agents.length > 1
  if (!hasModels && !hasAgents && !sessionID) return null

  const active = completion?.loaded ? effectiveModel(completion.models, completion.model) : null
  const modelName = active?.name ?? t(hasModels || hasAgents ? "chat.defaultChoice" : "capabilities.title")
  const modelLabel =
    active && completion && completion.model === active.id && completion.variant ? `${modelName}: ${completion.variant}` : modelName
  const agentName = hasAgents && completion
    ? completion.agents.find((entry) => entry.id === completion.agent)?.name ?? t("chat.defaultChoice")
    : null

  return (
    <div className="relative mb-1.5 flex min-w-0">
      <button
        type="button"
        ref={triggerRef}
        data-testid="composer-options-trigger"
        aria-expanded={open}
        aria-controls={open ? panelID : undefined}
        aria-haspopup="true"
        onClick={() => setOpen((value) => !value)}
        className="btn btn-ghost btn-xs min-w-0 gap-1 px-1 text-xs text-muted pointer-coarse:min-h-11"
      >
        <span data-testid="composer-options-model" className="truncate">
          {modelLabel}
        </span>
        {agentName ? (
          <span data-testid="composer-options-agent" className="truncate">
            <span aria-hidden="true"> · </span>
            {agentName}
          </span>
        ) : null}
        <span aria-hidden="true" className="text-[10px]">
          ▾
        </span>
      </button>

      {open ? (
        <div
          id={panelID}
          ref={panelRef}
          role="group"
          aria-label={t("composer.optionsLabel")}
          tabIndex={-1}
          data-testid="composer-options-menu"
          className="absolute start-0 bottom-full z-50 mb-2 flex max-h-[min(24rem,60vh)] w-[min(20rem,calc(100vw-2rem))] flex-col gap-2 overflow-y-auto rounded-row border border-subtle bg-elevated p-2 shadow-lg outline-none"
        >
          {hasModels ? (
            <ModelSelect className="w-full" menuClassName="top-full mt-1" />
          ) : null}
          <AgentSelect />
          <EffortSelect />
          {sessionID ? <SessionCapabilityPicker key={sessionID} sessionID={sessionID} disabled={running} /> : null}
        </div>
      ) : null}
    </div>
  )
}
