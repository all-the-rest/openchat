import { useEffect, useId, useRef, useState } from "react"
import type { SessionInfo } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { SubagentStatusPanel } from "./SubagentStatusPanel"
import type { SubagentRunsValue } from "./useSubagentRuns"

interface SubagentStatusProps {
  state: SubagentRunsValue
  sessions: readonly SessionInfo[]
}

/**
 * Top-bar Status entry point (#93). It sits as its own header control (not
 * nested in the secondary-controls overflow) so its popover has one Escape
 * and outside-click owner and a 44 px coarse-pointer target at every width.
 */
export function SubagentStatus({ state, sessions }: SubagentStatusProps) {
  const t = useT()
  const [open, setOpen] = useState(false)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const panelID = useId()

  useEffect(() => {
    if (!open) return
    panelRef.current?.focus()
    const onPointerDown = (event: PointerEvent) => {
      const target = event.target
      if (!(target instanceof Node)) return
      if (panelRef.current?.contains(target) || triggerRef.current?.contains(target)) return
      setOpen(false)
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return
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

  return (
    <div className="relative shrink-0" data-testid="subagent-status">
      <button
        type="button"
        ref={triggerRef}
        data-testid="subagent-status-trigger"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-controls={panelID}
        onClick={() => setOpen((value) => !value)}
        className="btn btn-ghost btn-xs px-2 pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      >
        {t("chat.subagents.status")}
      </button>
      {open ? (
        <div
          id={panelID}
          ref={panelRef}
          role="dialog"
          aria-label={t("chat.subagents.panelLabel")}
          tabIndex={-1}
          data-testid="subagent-status-panel"
          className="absolute end-0 top-full z-50 mt-1 flex max-h-[70vh] w-80 max-w-[calc(100vw_-_2rem)] flex-col gap-2 overflow-y-auto rounded-row border border-subtle bg-elevated p-3 shadow-lg"
        >
          <SubagentStatusPanel state={state} sessions={sessions} />
        </div>
      ) : null}
    </div>
  )
}
