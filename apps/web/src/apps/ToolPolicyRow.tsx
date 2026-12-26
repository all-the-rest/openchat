import { useId, useRef, useState, type CSSProperties } from "react"
import type { McpToolMode, McpToolPolicy } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import type { MessageKey } from "../i18n"
import { RuneSurface } from "../rune/RuneSurface"
import { toolStandingRuleMessage } from "../chat/standingRule"
import type { AppNotice } from "./errors"
import { ToolRunForm, type ToolRunOutcome } from "./ToolRunForm"

/** Fixed mode vocabulary; the host's words map exactly, never renamed. */
const MODE_LABELS: Record<McpToolMode, MessageKey> = {
  allow: "apps.toolMode.allow",
  ask: "apps.toolMode.ask",
  block: "apps.toolMode.block",
}

// Allow is rendered through the shared standing-rule formatter instead, so
// its exact rule text is not a second copy here.
const RULE_KEYS: Record<Exclude<McpToolMode, "allow">, MessageKey> = {
  ask: "apps.toolRule.ask",
  block: "apps.toolRule.block",
}

/** Known classification vocabulary only; anything else reads as unknown. */
function classificationKey(classification: string): MessageKey {
  if (classification === "read") return "apps.toolClass.read"
  if (classification === "write") return "apps.toolClass.write"
  return "apps.toolClass.unknown"
}

// Narrowest 236 pt policy-row content column: 320 px viewport − 32 pt
// `AppsPage` `px-4` − 2 pt `ServerRow` `border` − 24 pt `px-3` − 2 pt
// `ToolPolicyRow` `border` − 24 pt `px-3`. Mirrored in
// `tool_policy_write_default_note_copy.rs`: 18 conservative code-point columns
// = 13.11 pt/col ≥ one full-width 13 px glyph advance for `text-xs`.
const NOTE_COLUMNS = 18
const NOTE_LINE = 17 // --text-xs--line-height: 1.0625rem
export const TOOL_POLICY_WRITE_DEFAULT_NOTE_COPY_MIN_SEAT = 17
export const TOOL_POLICY_WRITE_DEFAULT_NOTE_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `tool_policy_write_default_note_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function toolPolicyWriteDefaultNoteCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > TOOL_POLICY_WRITE_DEFAULT_NOTE_COPY_MAX_SEAT
    ? null
    : Math.max(TOOL_POLICY_WRITE_DEFAULT_NOTE_COPY_MIN_SEAT, required)
}
export const TOOL_POLICY_READ_ASK_NOTE_COPY_MIN_SEAT = 17
export const TOOL_POLICY_READ_ASK_NOTE_COPY_MAX_SEAT = 160

/** Exact canvas height mirrored by `host_seat` in `tool_policy_read_ask_note_copy.rs`; null above the cap keeps visible DOM copy (no island). */
export function toolPolicyReadAskNoteCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > TOOL_POLICY_READ_ASK_NOTE_COPY_MAX_SEAT
    ? null
    : Math.max(TOOL_POLICY_READ_ASK_NOTE_COPY_MIN_SEAT, required)
}

/**
 * One tool row of the server detail (#71): name, host description as plain
 * clamped text, the classification exactly as reported (read/write, or
 * unknown when the host supplied neither — never guessed), the enable
 * toggle, the permission mode with its exact effective rule, and the run
 * affordance for enabled, approved tools only.
 */
export function ToolPolicyRow({
  tool,
  busyAny,
  runOutcome,
  runError,
  onToggle,
  onMode,
  onRun,
}: {
  tool: McpToolPolicy
  /** Any detail action is running; every control in the panel waits. */
  busyAny: boolean
  runOutcome: ToolRunOutcome | null
  runError: AppNotice | null
  onToggle(tool: McpToolPolicy, enabled: boolean): void
  onMode(tool: McpToolPolicy, mode: McpToolMode): void
  onRun(tool: McpToolPolicy, args: Record<string, unknown>): void
}) {
  const t = useT()
  const modeID = useId()
  const ruleID = `${modeID}-rule`
  const runPanelID = useId()
  const runOpenerRef = useRef<HTMLButtonElement>(null)
  const [runOpen, setRunOpen] = useState(false)
  // Closing unmounts the form (and its Close button); hand focus back to
  // the Run opener instead of dropping it to <body> (spec 09).
  const closeRunForm = () => {
    setRunOpen(false)
    if (runOpenerRef.current !== null) runOpenerRef.current.focus()
    else document.querySelector<HTMLElement>('[data-testid="apps-tools-panel"]')?.focus()
  }
  const classificationLabel = t(classificationKey(tool.classification))
  const runnable = tool.enabled && !tool.pending
  const ruleMessage =
    tool.mode === "allow"
      ? toolStandingRuleMessage(tool.name)
      : {
          key: RULE_KEYS[tool.mode],
          values: { tool: tool.name, classification: classificationLabel },
        }
  const noteText = t("apps.toolWriteDefault")
  const noteSeat = toolPolicyWriteDefaultNoteCopySeat(noteText)
  const noteSeatStyle = {
    "--tool-policy-write-default-note-copy-seat": `${noteSeat ?? 0}px`,
  } as CSSProperties
  const readAskNoteText = t("apps.toolReadAskNote")
  const readAskNoteSeat = toolPolicyReadAskNoteCopySeat(readAskNoteText)
  const readAskNoteSeatStyle = {
    "--tool-policy-read-ask-note-copy-seat": `${readAskNoteSeat ?? 0}px`,
  } as CSSProperties

  return (
    <li
      data-testid="apps-tool"
      data-tool-name={tool.name}
      className="flex flex-col gap-1 rounded-row border border-subtle bg-surface px-3 py-2"
    >
      <div className="flex flex-wrap items-center gap-2">
        <span className="min-w-0 font-medium break-all">{tool.name}</span>
        <span className="badge badge-sm badge-outline">{classificationLabel}</span>
        {tool.pending ? (
          <span data-testid="apps-tool-pending" className="badge badge-sm badge-warning">
            {t("apps.tools.pending")}
          </span>
        ) : null}
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            className="toggle toggle-sm"
            data-tool-control={`toggle:${tool.name}`}
            checked={tool.enabled}
            disabled={busyAny || tool.pending}
            onChange={(event) => onToggle(tool, event.target.checked)}
          />
          <span>
            {tool.name} {t(tool.enabled ? "apps.toolEnabled" : "apps.toolDisabled")}
          </span>
        </label>
        <span className="flex items-center gap-2">
          <label htmlFor={modeID} className="text-sm text-muted">
            {t("apps.toolPermissionLabel")}
          </label>
          <select
            id={modeID}
            className="select select-sm"
            data-tool-control={`mode:${tool.name}`}
            value={tool.mode}
            disabled={busyAny || tool.pending}
            aria-label={t("apps.toolPermission", { tool: tool.name })}
            aria-describedby={ruleID}
            onChange={(event) => onMode(tool, event.target.value as McpToolMode)}
          >
            {(Object.keys(MODE_LABELS) as McpToolMode[]).map((mode) => (
              <option key={mode} value={mode}>
                {t(MODE_LABELS[mode])}
              </option>
            ))}
          </select>
        </span>
      </div>
      {tool.description ? (
        <p className="line-clamp-3 text-sm break-words whitespace-pre-wrap text-secondary">
          {tool.description}
        </p>
      ) : null}
      <p id={ruleID} data-testid="apps-tool-rule" className="text-xs text-muted">
        {tool.pending
          ? t("apps.toolRule.pending", { tool: tool.name, classification: classificationLabel })
          : t(ruleMessage.key, ruleMessage.values)}
      </p>
      {!tool.pending && tool.classification === "write" && tool.mode === "ask" ? (
        <div
          className={noteSeat === null ? "" : "relative min-h-[var(--tool-policy-write-default-note-copy-seat)]"}
          style={noteSeatStyle}
        >
          <p className="text-xs text-muted break-words">{noteText}</p>
          {noteSeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--tool-policy-write-default-note-copy-seat)]"
            >
              <RuneSurface
                island="openchat-tool-policy-write-default-note-copy"
                props={{ noteText, seat: noteSeat }}
                className="h-[var(--tool-policy-write-default-note-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
      ) : null}
      {!tool.pending && tool.classification === "read" && tool.mode === "ask" ? (
        <div
          className={readAskNoteSeat === null ? "" : "relative min-h-[var(--tool-policy-read-ask-note-copy-seat)]"}
          style={readAskNoteSeatStyle}
        >
          <p className="text-xs text-muted break-words">{readAskNoteText}</p>
          {readAskNoteSeat === null ? null : (
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-[var(--tool-policy-read-ask-note-copy-seat)]"
            >
              <RuneSurface
                island="openchat-tool-policy-read-ask-note-copy"
                props={{ noteText: readAskNoteText, seat: readAskNoteSeat }}
                className="h-[var(--tool-policy-read-ask-note-copy-seat)] w-full"
              />
            </div>
          )}
        </div>
      ) : null}
      {runnable ? (
        <div className="flex flex-col gap-2">
          <div>
            <button
              ref={runOpenerRef}
              type="button"
              data-testid="apps-tool-run-open"
              aria-expanded={runOpen}
              aria-controls={runPanelID}
              disabled={busyAny}
              aria-label={t("apps.toolRun.openFor", { tool: tool.name })}
              onClick={() => setRunOpen((open) => !open)}
              className="btn btn-sm"
            >
              {t("apps.toolRun.open")}
            </button>
          </div>
          {runOpen ? (
            <ToolRunForm
              id={runPanelID}
              tool={tool}
              busy={busyAny}
              outcome={runOutcome}
              error={runError}
              onSubmit={(args) => onRun(tool, args)}
              onClose={closeRunForm}
            />
          ) : null}
        </div>
      ) : null}
    </li>
  )
}
