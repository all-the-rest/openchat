import type { ReasoningPart } from "@openchat/contracts"
import { useEffect, useId, useState } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import type { RuneActionEvent } from "../rune/events"

/** The island's disclosure state, or null for anything else it may bubble. */
function expandedDetail(event: RuneActionEvent): boolean | null {
  const expanded = event.payload.expanded
  return event.action === "set-expanded" && typeof expanded === "boolean" ? expanded : null
}

/**
 * The model's reasoning as the Rune island `openchat-reasoning-block` (#165,
 * #261): a disclosure header plus a labelled scrollable panel. The host keeps
 * the i18n catalogue and passes every visible string in.
 *
 * The host owns the expanded state: the island renders the `expanded` prop and
 * reports a toggle through the change event; the host updates its state, sizes
 * the seat and passes the new state back. Streaming opens the disclosure and
 * settles it closed, as before. The panel id comes from `useId()` (sanitized to
 * Rune anchor-id characters) so `aria-controls` names a distinct DOM node for
 * each block on the page.
 */
export function ReasoningBlock({
  part,
  streaming,
}: {
  part: ReasoningPart
  streaming: boolean
}) {
  const t = useT()
  const [expanded, setExpanded] = useState(streaming)
  const rawId = useId()
  const panelId = `reasoning-panel-${rawId.replace(/[^A-Za-z0-9_-]/g, "_")}`

  // Expanded while the model reasons; collapsed once the message settles.
  useEffect(() => {
    setExpanded(streaming)
  }, [streaming])

  return (
    <RuneSurface
      island="openchat-reasoning-block"
      props={{
        title: t("render.reasoning"),
        streamingText: t("render.reasoningStreaming"),
        text: part.text,
        streaming,
        expanded,
        panelId,
      }}
      onChange={(event) => {
        const next = expandedDetail(event)
        if (next !== null) setExpanded(next)
      }}
      // Collapsed: the 32px header row. Expanded: the header plus the panel's
      // `max-h-96` cap (384px), the same content limit the React panel had.
      className={`w-full ${expanded ? "h-[416px]" : "h-8"}`}
    />
  )
}
