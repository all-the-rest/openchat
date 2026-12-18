/**
 * The session side panel's three seats (spec 15 MV-09), rendered from the
 * shared `useSessionSidePanel` hook in `ChatPage`: the header toggle, the
 * load-error strip under the header, and the panel view (non-modal rail
 * ≥1024 px, modal sheet at 640–1023 px, full-screen modal below 640 px).
 * Lazy-loaded by `ChatPage` (the `ChatMenu` precedent) so this JSX — and
 * `ChatFilesContent` with it — rides its own chunk instead of growing the
 * ChatPage chunk past its bundle-contract ceiling. State semantics live in
 * the hook module; everything here is presentation plus the panel's own
 * scroll area (the transcript's scroller is never touched).
 */
import { ArtifactsIcon, ChevronDownIcon, CloseIcon, PaperclipIcon } from "../components/icons"
import { useT } from "../i18n/provider"
import { DocumentEditorPanel } from "../artifacts/DocumentEditorPanel"
import { ChatFilesContent, ChatFilesError } from "./ChatFiles"
import type { SessionSidePanelControls } from "./useSessionSidePanel"

/**
 * The header toggle. Honest absence: with no loaded files (still loading,
 * empty, or a failed read with nothing stale to show) it renders nothing,
 * exactly as the inline block used to — there is no disabled empty panel.
 * A document target keeps it alive without files and names the document.
 * The count is the loaded list's length; no extra read is invented for it.
 */
export function SessionSidePanelToggle({ panel }: { panel: SessionSidePanelControls }) {
  const t = useT()
  if (!panel.showToggle) return null
  const documentView = panel.view === "document" && panel.document.target !== null
  const label = documentView
    ? (panel.document.target?.title ?? t("document.panelTitle"))
    : t("files.title")
  return (
    <button
      type="button"
      ref={panel.toggleRef}
      data-testid="session-files-toggle"
      aria-expanded={panel.open}
      aria-controls={panel.open ? panel.panelID : undefined}
      aria-haspopup={panel.presentation === "rail" ? undefined : "dialog"}
      title={documentView ? label : t("files.panelTitle")}
      onClick={panel.onToggle}
      className="btn btn-ghost btn-sm min-h-11 shrink-0 gap-1.5 lg:min-h-0 lg:pointer-coarse:min-h-11"
    >
      {documentView ? (
        <ArtifactsIcon className="size-4" />
      ) : (
        <PaperclipIcon className="size-4" />
      )}
      <span className="max-w-40 truncate">{label}</span>
      {documentView ? null : (
        <>
          {" "}
          <span data-testid="session-files-count" className="badge badge-ghost badge-sm">
            {panel.count}
          </span>
        </>
      )}
    </button>
  )
}

/** The load-error strip in its old seat under the header, while no panel is open. */
export function SessionSidePanelLoadError({ panel }: { panel: SessionSidePanelControls }) {
  if (panel.files.status !== "error" || panel.open) return null
  return <ChatFilesError onRetry={panel.files.retryLoad} />
}

export function SessionSidePanelView({ panel }: { panel: SessionSidePanelControls }) {
  const t = useT()
  if (!panel.open) return null

  const presentation = panel.presentation
  const touchTarget =
    presentation === "rail"
      ? "pointer-coarse:min-h-11 pointer-coarse:min-w-11"
      : "min-h-11 min-w-11"
  const documentView = panel.view === "document"
  const panelTitle = documentView
    ? (panel.document.target?.title ?? t("document.panelTitle"))
    : t("files.panelTitle")

  const body = documentView ? (
    <>
      {panel.discardPrompt ? (
        <div
          role="alert"
          data-testid="document-discard-prompt"
          className="mb-3 flex flex-col gap-2 rounded-card border border-subtle bg-surface p-3"
        >
          <p className="text-sm">{t("document.discardPrompt")}</p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              data-testid="document-discard"
              onClick={panel.discardAndClose}
              className={`btn btn-error btn-sm ${touchTarget}`}
            >
              {t("document.discard")}
            </button>
            <button
              type="button"
              data-testid="document-keep-editing"
              onClick={panel.keepEditing}
              className={`btn btn-ghost btn-sm ${touchTarget}`}
            >
              {t("document.keepEditing")}
            </button>
          </div>
        </div>
      ) : null}
      <DocumentEditorPanel editor={panel.document} sessionID={panel.sessionID} />
    </>
  ) : panel.files.status === "error" ? (
    <div className="flex flex-col items-start gap-2 text-sm text-muted">
      <p>{t("files.loadFailed")}</p>
      <button
        type="button"
        onClick={panel.files.retryLoad}
        className={`btn btn-ghost btn-sm ${touchTarget}`}
      >
        {t("files.retry")}
      </button>
    </div>
  ) : panel.files.data && panel.files.loadedSession === panel.sessionID ? (
    <div className="flex flex-col gap-1.5">
      <ChatFilesContent
        sessionID={panel.sessionID}
        files={panel.files}
        showHeading={false}
        embedded
        onDeleted={panel.onDeleted}
      />
    </div>
  ) : null

  const header = (
    <div
      className={`flex shrink-0 items-center gap-2 border-b border-subtle ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pb-2.5 ${
        presentation === "rail"
          ? "pt-2.5"
          : "pt-[max(0.625rem,env(safe-area-inset-top))]"
      }`}
    >
      {presentation === "fullscreen" ? (
        <button
          type="button"
          data-testid="session-files-panel-back"
          aria-label={t("files.panelBack")}
          title={t("files.panelBack")}
          onClick={() => panel.closePanel(true)}
          className={`btn btn-ghost btn-sm btn-square shrink-0 ${touchTarget}`}
        >
          <ChevronDownIcon className="size-4 -rotate-90" />
        </button>
      ) : null}
      <h2
        id={panel.titleID}
        ref={panel.headingRef}
        tabIndex={-1}
        className="min-w-0 flex-1 truncate text-sm font-semibold outline-none"
      >
        {panelTitle}
      </h2>
      {documentView && panel.count > 0 ? (
        <button
          type="button"
          data-testid="session-document-back"
          aria-label={t("document.backToFiles")}
          title={t("document.backToFiles")}
          onClick={panel.showFiles}
          className={`btn btn-ghost btn-sm btn-square shrink-0 ${touchTarget}`}
        >
          <PaperclipIcon className="size-4" />
        </button>
      ) : null}
      {presentation === "fullscreen" ? null : (
        <button
          type="button"
          data-testid="session-files-panel-close"
          aria-label={t("files.panelClose")}
          title={t("files.panelClose")}
          onClick={() => panel.closePanel(true)}
          className={`btn btn-ghost btn-sm btn-square shrink-0 ${touchTarget}`}
        >
          <CloseIcon className="size-4" />
        </button>
      )}
    </div>
  )

  if (presentation === "rail") {
    return (
      <aside
        ref={(node) => {
          panel.panelRef.current = node
        }}
        id={panel.panelID}
        data-testid="session-files-panel"
        data-presentation="rail"
        aria-labelledby={panel.titleID}
        className="flex w-[320px] shrink-0 flex-col border-s border-subtle bg-app"
      >
        {header}
        <div className="min-h-0 flex-1 overflow-y-auto ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">{body}</div>
      </aside>
    )
  }

  if (presentation === "sheet") {
    return (
      <div className="fixed inset-0 z-50" data-testid="session-files-panel-root">
        <div
          data-testid="session-files-panel-backdrop"
          // Click, not pointerdown (AddMenu sheet): the focus move after a
          // pointerdown would undo the restore-to-toggle.
          onClick={() => panel.closePanel(true)}
          className="absolute inset-0 bg-scrim"
        />
        <div
          ref={(node) => {
            panel.panelRef.current = node
          }}
          id={panel.panelID}
          role="dialog"
          aria-modal="true"
          aria-labelledby={panel.titleID}
          data-testid="session-files-panel"
          data-presentation="sheet"
          onKeyDown={panel.onPanelKeyDown}
          className="absolute inset-y-0 end-0 flex w-[min(368px,100vw)] flex-col border-s border-subtle bg-elevated shadow-lg"
        >
          {header}
          <div className="min-h-0 flex-1 overflow-y-auto ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">{body}</div>
        </div>
      </div>
    )
  }

  return (
    <div className="fixed inset-0 z-50" data-testid="session-files-panel-root">
      <div
        ref={(node) => {
          panel.panelRef.current = node
        }}
        id={panel.panelID}
        role="dialog"
        aria-modal="true"
        aria-labelledby={panel.titleID}
        data-testid="session-files-panel"
        data-presentation="fullscreen"
        onKeyDown={panel.onPanelKeyDown}
        className="absolute inset-0 flex flex-col bg-app"
      >
        {header}
        <div className="min-h-0 flex-1 overflow-y-auto ps-[max(1rem,env(safe-area-inset-left))] pe-[max(1rem,env(safe-area-inset-right))] pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
          {body}
        </div>
      </div>
    </div>
  )
}
