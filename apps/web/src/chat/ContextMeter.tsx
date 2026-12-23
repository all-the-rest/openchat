import type { TokenUsage } from "@openchat/contracts"
import { RuneSurface } from "../rune/RuneSurface"
import { useCompletionOrNull } from "./completion"
import { contextFill } from "./context-fill"

/**
 * The header's context fill. It needs both halves to say anything true: the
 * model's window and the last reported usage. Either missing renders a neutral
 * dash with an explanatory label instead of an invented number.
 *
 * The arithmetic stays here (`contextFill`); the Rune island (#165, #261)
 * formats the numbers in the active locale and renders the meter.
 */
export function ContextMeter({ usage }: { usage: TokenUsage | null }) {
  const completion = useCompletionOrNull()
  const effectiveModel =
    completion?.model ?? completion?.models.find((entry) => entry.default)?.id ?? null
  const limit =
    completion?.models.find((entry) => entry.id === effectiveModel)?.contextLimit ?? null
  const fill = contextFill(usage, limit)

  return (
    <RuneSurface
      island="openchat-context-meter"
      props={{ fill }}
      // The Rune canvas fills its host and falls back to 300x150 without an
      // explicit size: pin the seat to one text line so the header keeps its
      // 52px height and the title keeps its room. Wide enough for a 1M-token
      // German label near full.
      className="h-5 w-52 shrink-0"
    />
  )
}
