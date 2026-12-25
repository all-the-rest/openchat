import type { CSSProperties } from "react"
import { useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import type { DocumentEditor } from "./useDocumentEditor"

// Narrowest mount column: SessionSidePanelView's 320 px rail has a 1 px border
// + `px-4` (16 px each side) = 287 pt, and this card's `p-3` (12 px each side)
// + 1 px border leaves a 261 pt copy column (~260 pt). The 368 px sheet and
// fullscreen (<640 px) presentations are wider.
// Resolved system-ui (DejaVu Sans on Linux) measures 14 px semibold at ~9.7 pt
// per glyph (bold alphabet average), so 26 columns = 253 pt <= 260 pt; 13 px
// regular body text averages ~6.4-6.7 pt/char on the real localized strings
// and ~8.03 pt/char across the full alphabet, so 32 columns = 257 pt <= 260 pt.
const TITLE_COLUMNS = 26
const BODY_COLUMNS = 32
const TITLE_LINE = 20 // --text-sm--line-height: 1.25rem
const BODY_LINE = 17 // --text-xs--line-height: 1.0625rem
const COPY_GAP = 8 // gap-2 between h3 and p

/**
 * Exact island canvas height in points for the conflict title + body copy,
 * mirrored by `MIN_SEAT`/`MAX_SEAT` in
 * `apps/web-rune/src/document_conflict_copy.rs` (45..=320). 20 pt per
 * `text-sm` title line (26 conservative columns), 8 pt `gap-2`, 17 pt per
 * `text-xs` body line (32 conservative columns). No scroll viewport: the seat
 * covers every wrapped line of the localized version-number body in the
 * narrowest 320 px column, and the island has no focusable nodes. The two
 * `<pre>` panes, their error/loading paragraphs and both action buttons stay
 * DOM below the overlay (scrollable user content is never islanded).
 */
export function documentConflictSeat(titleText: string, bodyText: string): number {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  return Math.min(
    320,
    Math.max(45, TITLE_LINE * titleLines + COPY_GAP + BODY_LINE * bodyLines),
  )
}

/**
 * A refused stale save: the local draft and the current head side by side.
 *
 * Nothing is replaced automatically. "Load current version" re-reads the
 * lineage and replaces the editor only after the click; "Keep my text and save
 * on top" retries the draft against the freshest head. The version list owns
 * restoring an old version, so this card never rewrites history.
 */
export function DocumentConflict({ editor }: { editor: DocumentEditor }) {
  const t = useT()
  const conflict = editor.conflict
  if (!conflict) return null
  const currentVersion = conflict.current?.version
  const parentVersion = conflict.parent?.version ?? conflict.current?.version
  const titleText = t("document.conflictTitle")
  const bodyText = t("document.conflictBody", {
    current: String(currentVersion ?? "?"),
    parent: String(parentVersion ?? "?"),
  })
  const seat = documentConflictSeat(titleText, bodyText)
  const seatStyle = { "--document-conflict-copy-seat": `${seat}px` } as CSSProperties

  return (
    <section
      role="alert"
      data-testid="document-conflict"
      aria-labelledby="document-conflict-title"
      className="flex flex-col gap-2 rounded-card border border-warning/40 bg-warning/5 p-3"
    >
      <div
        className="relative flex h-[var(--document-conflict-copy-seat)] flex-col gap-2"
        style={seatStyle}
      >
        <h3 id="document-conflict-title" className="text-sm font-semibold">
          {titleText}
        </h3>
        <p className="text-xs text-muted">{bodyText}</p>
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <RuneSurface
            island="openchat-document-conflict-copy"
            props={{ titleText, bodyText, seat }}
            className="h-[var(--document-conflict-copy-seat)] w-full"
          />
        </div>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-xs font-medium">{t("document.yourDraft")}</h4>
          <pre
            data-testid="document-conflict-draft"
            className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-2 text-xs"
          >
            {editor.draft}
          </pre>
        </div>
        <div className="flex min-w-0 flex-col gap-1">
          <h4 className="text-xs font-medium">{t("document.currentVersion")}</h4>
          {editor.conflictSource !== null ? (
            <pre
              data-testid="document-conflict-current"
              className="max-h-40 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-2 text-xs"
            >
              {editor.conflictSource}
            </pre>
          ) : editor.conflictSourceError ? (
            <p data-testid="document-conflict-current-error" className="text-xs text-muted">
              {t("artifacts.documentSourceFailed")}
            </p>
          ) : (
            <p role="status" className="text-xs text-muted">
              {t("artifacts.viewerLoading")}
            </p>
          )}
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="document-load-current"
          disabled={editor.saving || editor.loading}
          onClick={() => void editor.loadCurrent()}
          className="btn btn-sm pointer-coarse:min-h-11"
        >
          {t("document.loadCurrent")}
        </button>
        <button
          type="button"
          data-testid="document-save-on-top"
          disabled={editor.saving || conflict.current === null}
          onClick={() => void editor.saveOnTop()}
          className="btn btn-primary btn-sm pointer-coarse:min-h-11"
        >
          {t("document.saveOnTop")}
        </button>
      </div>
    </section>
  )
}
