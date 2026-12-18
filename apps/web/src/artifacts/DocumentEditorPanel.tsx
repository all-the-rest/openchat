import { ARTIFACT_MAX_BYTES } from "@openchat/contracts"
import { lazy, Suspense, useId, useState, type KeyboardEvent } from "react"
import { readDraft } from "../chat/drafts"
import { documentReference, insertDocumentReference } from "../chat/document-ref"
import { requestComposerText } from "../chat/composerFill"
import { useI18n, useT } from "../i18n/provider"
import { DocumentConflict } from "./DocumentConflict"
import { DocumentVersions } from "./DocumentVersions"
import { EmailDocumentFields } from "./EmailDocumentFields"
import { formatBytes } from "./files"
import type { DocumentEditor } from "./useDocumentEditor"

// The Markdown renderer is already in the chat graph; importing it again
// from this lazy panel chunk reshapes the bundle's chunk graph (the route
// entry stops being a direct dynamic import). The preview is only mounted on
// its tab, so it loads on demand.
const Markdown = lazy(() =>
  import("../render/Markdown").then((module) => ({ default: module.Markdown })),
)

const ENCODER = new TextEncoder()

type EditorTab = "source" | "preview"

/**
 * The `document` view of the session side panel: a labelled source editor with
 * a Source/Preview tab (markdown through the existing renderer, text as a
 * `<pre>`), a UTF-8 byte counter against the shared 1 MiB cap, the save/status
 * toolbar, the conflict card and the version list.
 *
 * html-email swaps only the editing surface: `EmailDocumentFields` edits the
 * subject and body of the same draft, so save, conflict and versions stay the
 * one shared path below. A failed lineage read shows the clicked source
 * read-only.
 */
export function DocumentEditorPanel({
  editor,
  sessionID,
}: {
  editor: DocumentEditor
  /** Owner of the composer draft the revision reference is inserted into. */
  sessionID: string
}) {
  const t = useT()
  const { locale } = useI18n()
  const [tab, setTab] = useState<EditorTab>("source")
  const [instruction, setInstruction] = useState("")
  const sourceID = useId()
  const counterID = useId()
  const instructionID = useId()
  const sourceTabID = useId()
  const previewTabID = useId()
  const sourcePanelID = useId()
  const previewPanelID = useId()
  const tabID = (entry: EditorTab) => (entry === "source" ? sourceTabID : previewTabID)
  const panelID = (entry: EditorTab) => (entry === "source" ? sourcePanelID : previewPanelID)

  // Arrow keys move between the tabs (the WAI-ARIA tabs pattern); each tab
  // stays the only tab in the roving tab order.
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const order: EditorTab[] = ["source", "preview"]
    const focused = order.findIndex((entry) => tabID(entry) === (event.target as HTMLElement).id)
    const from = focused === -1 ? order.indexOf(tab) : focused
    const delta = event.key === "ArrowRight" ? 1 : -1
    const next = order[(from + delta + order.length) % order.length] as EditorTab
    setTab(next)
    document.getElementById(tabID(next))?.focus()
  }

  if (!editor.target) return null

  const kind = editor.head?.kind ?? editor.target.kind
  const email = kind === "html-email"

  if (editor.readOnly) {
    return (
      <section aria-label={editor.target.title} className="flex flex-col gap-2">
        <p className="text-sm" data-testid="document-read-only">
          {t("document.readOnlyLineage")}
        </p>
        {editor.readOnlySource === null ? (
          <p data-testid="document-read-only-error" className="text-xs text-muted">
            {t("artifacts.documentSourceFailed")}
          </p>
        ) : (
          <pre
            data-testid="document-read-only-source"
            className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-2 text-xs"
          >
            {editor.readOnlySource}
          </pre>
        )}
        <button
          type="button"
          data-testid="document-retry"
          onClick={() => editor.retry()}
          className="btn btn-ghost btn-sm self-start pointer-coarse:min-h-11"
        >
          {t("artifacts.retry")}
        </button>
      </section>
    )
  }

  if (editor.loading && editor.head === null) {
    return (
      <p role="status" className="text-sm text-muted">
        {t("document.loading")}
      </p>
    )
  }

  if (editor.sourceError) {
    return (
      <section aria-label={editor.target.title} className="flex flex-col gap-2">
        <p className="text-sm" data-testid="document-source-error">
          {t("artifacts.documentSourceFailed")}
        </p>
        <button
          type="button"
          data-testid="document-retry"
          onClick={() => editor.retry()}
          className="btn btn-ghost btn-sm self-start pointer-coarse:min-h-11"
        >
          {t("artifacts.retry")}
        </button>
      </section>
    )
  }

  const bytes = ENCODER.encode(editor.draft).byteLength
  const overCap = bytes > ARTIFACT_MAX_BYTES
  const emptyDraft = editor.draft.trim().length === 0
  const head = editor.head
  const versionLine = head
    ? t("document.versionLine", {
        version: String(head.version),
        count: String(editor.versions.length),
      })
    : null

  const status = editor.saveFailure
    ? t(editor.saveFailure === "invalid" ? "document.saveRejected" : "document.saveFailed")
    : editor.savedVersion !== null
      ? t("document.savedVersion", { version: String(editor.savedVersion) })
      : editor.dirty
        ? t("document.unsaved")
        : t("document.upToDate")

  /**
   * The revision loop's user half: one visible block naming the document and
   * its head version goes into the composer draft. Nothing is sent, and the
   * token the agent reads is exactly the text the owner sees.
   */
  const askRevision = () => {
    const target = editor.target
    if (!target || !head) return
    const reference = { documentID: target.documentID, version: head.version }
    const request = t("document.revisionRequest", {
      title: target.title,
      reference: documentReference(reference),
    })
    const trimmed = instruction.trim()
    const block = trimmed.length > 0 ? `${request}\n\n${trimmed}` : request
    const draft = readDraft(sessionID)
    const next = insertDocumentReference(draft, reference, block)
    requestComposerText(sessionID, next)
    // A repeated click on the same reference is a no-op: keep the typed
    // instruction so it is not silently dropped.
    if (next !== draft) setInstruction("")
  }

  return (
    <section aria-label={editor.target.title} className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-xs text-muted" data-testid="document-version-line">
          {versionLine}
        </p>
        {email ? null : (
          <div
            role="tablist"
            aria-label={t("document.viewTabs")}
            className="tabs tabs-box tabs-xs"
            onKeyDown={onTabKeyDown}
          >
            {(["source", "preview"] as const).map((entry) => (
              <button
                key={entry}
                id={tabID(entry)}
                type="button"
                role="tab"
                aria-selected={tab === entry}
                aria-controls={panelID(entry)}
                tabIndex={tab === entry ? 0 : -1}
                data-testid={`document-tab-${entry}`}
                onClick={() => setTab(entry)}
                className="tab pointer-coarse:min-h-11"
              >
                {t(entry === "source" ? "document.source" : "document.preview")}
              </button>
            ))}
          </div>
        )}
      </div>

      {email ? (
        <EmailDocumentFields
          key={editor.target.documentID}
          draft={editor.draft}
          onChange={editor.setDraft}
          describedBy={counterID}
        />
      ) : (
        <>
          <div
            role="tabpanel"
            id={sourcePanelID}
            aria-labelledby={sourceTabID}
            hidden={tab !== "source"}
          >
            {tab === "source" ? (
              <label htmlFor={sourceID} className="flex flex-col gap-1">
                <span className="text-xs font-medium">{t("document.sourceLabel")}</span>
                <textarea
                  id={sourceID}
                  data-testid="document-editor-source"
                  value={editor.draft}
                  aria-describedby={counterID}
                  spellCheck={false}
                  onChange={(event) => editor.setDraft(event.target.value)}
                  className="textarea min-h-64 w-full resize-y font-mono text-xs leading-relaxed"
                />
              </label>
            ) : null}
          </div>

          <div
            role="tabpanel"
            id={previewPanelID}
            aria-labelledby={previewTabID}
            hidden={tab !== "preview"}
          >
            {tab === "preview" ? (
              kind === "markdown" ? (
                <div
                  data-testid="document-editor-preview"
                  className="max-h-96 overflow-y-auto rounded-card border border-subtle bg-app p-3 text-sm"
                >
                  <Suspense fallback={null}><Markdown text={editor.draft} /></Suspense>
                </div>
              ) : (
                <pre
                  data-testid="document-editor-preview"
                  className="max-h-96 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-3 text-xs"
                >
                  {editor.draft}
                </pre>
              )
            ) : null}
          </div>
        </>
      )}
      <p
        id={counterID}
        data-testid="document-byte-counter"
        className={`text-xs ${overCap ? "text-error" : "text-muted"}`}
      >
        {t("document.byteCount", {
          used: formatBytes(bytes, locale),
          max: formatBytes(ARTIFACT_MAX_BYTES, locale),
        })}
      </p>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="document-save"
          disabled={
            !editor.dirty || editor.saving || overCap || emptyDraft || editor.conflict !== null
          }
          onClick={() => void editor.save()}
          className="btn btn-primary btn-sm pointer-coarse:min-h-11"
        >
          {editor.saving ? t("document.saving") : t("document.save")}
        </button>
        <span role="status" aria-live="polite" className="text-xs text-muted">
          {status}
        </span>
      </div>

      {emptyDraft ? (
        <p data-testid="document-empty-hint" className="text-xs text-muted">
          {t("document.emptyDraft")}
        </p>
      ) : null}

      {email ? null : (
        <div className="flex flex-col gap-1.5 border-t border-subtle pt-3">
          <label htmlFor={instructionID} className="text-xs font-medium">
            {t("document.revisionInstruction")}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id={instructionID}
              data-testid="document-revision-instruction"
              value={instruction}
              onChange={(event) => setInstruction(event.target.value)}
              className="input input-sm min-w-0 flex-1"
            />
            <button
              type="button"
              data-testid="document-ask-revision"
              onClick={askRevision}
              className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
            >
              {t("document.askRevision")}
            </button>
          </div>
          {editor.dirty ? (
            <p className="text-xs text-muted" data-testid="document-revision-hint">
              {t("document.revisionSavedOnly")}
            </p>
          ) : null}
        </div>
      )}

      <DocumentConflict editor={editor} />

      <DocumentVersions
        versions={editor.versions}
        restoring={editor.saving}
        onRestore={(version) => void editor.restore(version)}
      />
    </section>
  )
}
