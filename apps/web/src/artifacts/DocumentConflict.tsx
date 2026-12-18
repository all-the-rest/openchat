import { useT } from "../i18n/provider"
import type { DocumentEditor } from "./useDocumentEditor"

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

  return (
    <section
      role="alert"
      data-testid="document-conflict"
      aria-labelledby="document-conflict-title"
      className="flex flex-col gap-2 rounded-card border border-warning/40 bg-warning/5 p-3"
    >
      <h3 id="document-conflict-title" className="text-sm font-semibold">
        {t("document.conflictTitle")}
      </h3>
      <p className="text-xs text-muted">
        {t("document.conflictBody", {
          current: String(currentVersion ?? "?"),
          parent: String(parentVersion ?? "?"),
        })}
      </p>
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
