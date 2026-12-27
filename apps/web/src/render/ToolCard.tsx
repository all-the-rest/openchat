import type { ToolPart, ToolStatus } from "@openchat/contracts"
import { useId, useState } from "react"
import type { CSSProperties } from "react"
import type { MessageKey } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { formatDuration } from "../lib/format"
import { RuneSurface } from "../rune/RuneSurface"
import type { RuneActionEvent } from "../rune/events"

const TRUNCATE_AT = 2000

const STATUS_KEYS: Record<ToolStatus, MessageKey> = {
  queued: "tool.status.queued",
  running: "tool.status.running",
  success: "tool.status.success",
  error: "tool.status.error",
}

// Seat constants mirrored by `apps/web-rune/src/tool_card.rs`; the host sizes
// the canvas from its state because a Rune island cannot size itself.
const CARD_BORDER = 2
const HEADER_H = 32
const TOGGLE_H = 28
const SECTION_BORDER = 1
const PANEL_CAP = 288
const PANEL_BOTTOM = 8
const SHOW_FULL_H = 24
const FOCUS_SLACK = 4
const ERROR_CHROME = 41
const ERROR_LINE = 18
const ERROR_TEXT_CAP = 96

type Section = "input" | "output"

interface ChangeIntent {
  section: Section
  expanded?: boolean
  full?: boolean
}

/** Strictly decodes the `openchat-tool-card-change` action payload. */
function changeIntent(event: RuneActionEvent): ChangeIntent | null {
  const { section, expanded, full } = event.payload
  if (event.action === "set-expanded" && (section === "input" || section === "output")) {
    return typeof expanded === "boolean" && full === undefined ? { section, expanded } : null
  }
  if (event.action === "set-full" && (section === "input" || section === "output")) {
    return typeof full === "boolean" && expanded === undefined ? { section, full } : null
  }
  return null
}

function truncated(text: string): boolean {
  return Array.from(text).length > TRUNCATE_AT
}

function sectionHeight(text: string | undefined, expanded: boolean): number {
  if (text === undefined) return 0
  if (!expanded) return SECTION_BORDER + TOGGLE_H + FOCUS_SLACK
  return (
    SECTION_BORDER +
    TOGGLE_H +
    PANEL_CAP +
    (truncated(text) ? SHOW_FULL_H : 0) +
    PANEL_BOTTOM +
    FOCUS_SLACK
  )
}

function errorHeight(error: string | null | undefined): number {
  if (!error) return 0
  const lines = error.split("\n").reduce(
    (total, line) => total + Math.max(1, Math.ceil(Array.from(line).length / 48)),
    0,
  )
  return ERROR_CHROME + Math.min(ERROR_TEXT_CAP, Math.max(ERROR_LINE, lines * ERROR_LINE))
}

/**
 * The transcript's tool card as the Rune island `openchat-tool-card` (#165,
 * #261): a header with name, duration and status, optional input/output
 * disclosures and an optional error section. Every visible string is formatted
 * here through i18n / `Intl`; the island receives strings only.
 *
 * All four disclosure/full-text states are host-owned so a locale switch
 * (which remounts the island) cannot diverge from the explicit canvas seat.
 * Panel ids come from `useId()` (sanitized to Rune anchor-id characters) so two
 * tool cards on one transcript keep distinct `aria-controls` anchors.
 */
export function ToolCard({ part }: { part: ToolPart }) {
  const t = useT()
  const { locale } = useI18n()
  const [inputExpanded, setInputExpanded] = useState(false)
  const [outputExpanded, setOutputExpanded] = useState(false)
  const [inputFull, setInputFull] = useState(false)
  const [outputFull, setOutputFull] = useState(false)
  const rawId = useId().replace(/[^A-Za-z0-9_-]/g, "_")
  const inputPanelId = `tool-input-panel-${rawId}`
  const outputPanelId = `tool-output-panel-${rawId}`

  const duration =
    part.startedAt !== undefined && part.endedAt !== undefined
      ? formatDuration(part.startedAt, part.endedAt, locale)
      : null
  const errorText = part.error || null
  const errorSectionHeight = errorHeight(errorText)

  const seat =
    CARD_BORDER +
    HEADER_H +
    errorSectionHeight +
    sectionHeight(part.input, inputExpanded) +
    sectionHeight(part.output, outputExpanded)

  const seatStyle = { "--tool-card-seat": `${seat}px` } as CSSProperties

  return (
    <div className="w-full" style={seatStyle} data-tool-card-seat={seat}>
      <RuneSurface
        island="openchat-tool-card"
        props={{
          name: part.name,
          durationText: duration,
          status: part.status,
          statusText: t(STATUS_KEYS[part.status]),
          errorTitle: errorText ? t("render.error") : null,
          errorText,
          errorHeight: errorText ? errorSectionHeight : null,
          inputText: part.input ?? null,
          inputLabel: t("render.toolInput"),
          inputPanelId,
          inputExpanded,
          inputFull,
          outputText: part.output ?? null,
          outputLabel: t("render.toolOutput"),
          outputPanelId,
          outputExpanded,
          outputFull,
          showFullText: t("render.showFull"),
          showLessText: t("render.showLess"),
        }}
        onChange={(event) => {
          const intent = changeIntent(event)
          if (!intent) return
          if (intent.expanded !== undefined) {
            if (intent.section === "input") setInputExpanded(intent.expanded)
            else setOutputExpanded(intent.expanded)
          } else if (intent.full !== undefined) {
            if (intent.section === "input") setInputFull(intent.full)
            else setOutputFull(intent.full)
          }
        }}
        className="w-full h-[var(--tool-card-seat)]"
      />
    </div>
  )
}
