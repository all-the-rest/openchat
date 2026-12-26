/**
 * Chat file list and its delete confirmation, rendered by the session
 * side panel (spec 15 MV-09) from the shared `useChatFiles` state. The
 * panel seat drops the former inline seat's outer section chrome and its
 * own heading (the panel supplies one), so quota, rows and the delete
 * confirmation are the same markup in both seats — identical apart from
 * the modal dialog's trap/restore and in-flight focus parking, which the
 * shared content carries everywhere. The former standalone inline
 * component was mounted nowhere in production and is removed; its suite
 * now drives this content through a hook harness (the session-panel
 * pattern), so only one production seat exists to drift.
 */
import { useRef, type KeyboardEvent as ReactKeyboardEvent } from "react"
import type { ChatFileInfo, ChatFilesResponse } from "@openchat/contracts"
import { api } from "../api/client"
import { ErrorBanner } from "../components/ErrorBanner"
import type { Locale } from "../i18n"
import { useI18n, useT } from "../i18n/provider"
import { RuneSurface } from "../rune/RuneSurface"
import { formatChatFileSize } from "./files"
import type { ChatFilesState } from "./useChatFiles"

// Narrowest `.modal-box` copy column: 320 px viewport × daisyUI
// `width: 91.6667%` = 293.3 px − 48 pt daisyUI `padding: 1.5rem` = 245 pt
// (`.modal` itself has `padding: 0`; `max-w-sm` = 384 px does not clamp at
// 320 px). 16 title columns allocate 15.3 pt/col (≥ 12 pt em at 16 px
// `text-base`), 18 body columns 13.6 pt/col (≥ 10.5 pt em at 14 px `text-sm`)
// — margin for wide CJK and emoji; ZWJ sequences are counted by their members.
const TITLE_COLUMNS = 16
const BODY_COLUMNS = 18
const TITLE_LINE = 26 // --text-base--line-height: 1.625rem
const BODY_LINE = 20 // --text-sm--line-height: 1.25rem
const BODY_MARGIN = 8 // mt-2
const MIN_SEAT = 58 // one title line + mt-2 + one body line
const MAX_SEAT = 320

/**
 * Exact island canvas height in points for the h3 + mt-2 p copy, mirrored by
 * `MIN_SEAT`/`MAX_SEAT`/`host_seat` in
 * `apps/web-rune/src/chat_files_delete_dialog_copy.rs` (58..=320). `bodyText`
 * already contains the full arbitrary `pendingDelete.displayName` interpolated
 * by `t()`, so its code-point count drives line wrapping. Return null instead
 * of clipping when the uncapped height exceeds the canvas limit; the host then
 * keeps the visible `break-words` DOM copy in the scrollable `.modal-box`.
 */
export function chatFilesDeleteDialogCopySeat(
  titleText: string,
  bodyText: string,
): number | null {
  const titleLines = Math.max(1, Math.ceil([...titleText].length / TITLE_COLUMNS))
  const bodyLines = Math.max(1, Math.ceil([...bodyText].length / BODY_COLUMNS))
  const required = TITLE_LINE * titleLines + BODY_MARGIN + BODY_LINE * bodyLines
  return required > MAX_SEAT ? null : Math.max(MIN_SEAT, required)
}

function quotaText(
  quota: ChatFilesResponse["quota"],
  locale: Locale,
): { used: string; total: string; percent: number } {
  const used = formatChatFileSize(quota.usedBytes, locale)
  const total = formatChatFileSize(quota.quotaBytes, locale)
  const percent =
    quota.quotaBytes > 0
      ? Math.min(100, Math.round((quota.usedBytes / quota.quotaBytes) * 100))
      : 0
  return { used, total, percent }
}

/** The load-error strip exactly as the inline seat rendered it. */
export function ChatFilesError({ onRetry }: { onRetry: () => void }) {
  const t = useT()
  return (
    <div className="shrink-0 border-b border-subtle bg-app px-4 py-1.5">
      <div className="mx-auto flex w-full max-w-[768px] items-center gap-2 text-xs text-muted">
        <span>{t("files.loadFailed")}</span>
        <button type="button" onClick={onRetry} className="btn btn-ghost btn-xs min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11">
          {t("files.retry")}
        </button>
      </div>
    </div>
  )
}

export function ChatFilesContent({
  sessionID,
  files,
  showHeading = true,
  embedded = false,
  onDeleted,
}: {
  sessionID: string
  files: ChatFilesState
  /** The panel seat supplies its own heading, so it passes false. */
  showHeading?: boolean
  /** Panel seat: the panel owns the scroll area, so the list does not cap its own height. */
  embedded?: boolean
  /** Called after a confirmed delete with the file count left in the stale read. */
  onDeleted?: (remaining: number) => void
}) {
  const t = useT()
  const { locale } = useI18n()
  const dialogRef = useRef<HTMLDivElement>(null)
  const invokerRef = useRef<HTMLButtonElement | null>(null)
  /** Stored name of the file whose Delete button opened the dialog. */
  const invokerFileRef = useRef<string | null>(null)
  const { data, pendingDelete, deleting, deleteFailed } = files

  if (!data) return null

  const { used, total, percent } = quotaText(data.quota, locale)
  const titleText = t("files.deleteTitle")
  const bodyText = pendingDelete
    ? t("files.deleteBody", { name: pendingDelete.displayName })
    : ""
  const seat = pendingDelete ? chatFilesDeleteDialogCopySeat(titleText, bodyText) : null

  const cancelDelete = () => {
    files.setPendingDelete(null)
    // The dialog unmounts with this state change; park focus on the file's
    // Delete button first so it never drops to <body>. The captured invoker
    // may be detached if the panel crossed a breakpoint seat while the
    // dialog was open (the content remounted), so re-resolve it in the
    // current seat by the stored file name recorded on activation. The
    // accessible name cannot adjudicate: two files may share a displayName.
    const invoker = invokerRef.current
    if (invoker?.isConnected) {
      invoker.focus()
      return
    }
    const invokerFile = invokerFileRef.current ?? pendingDelete?.name
    if (!invokerFile) return
    const scope = dialogRef.current?.closest<HTMLElement>(
      '[data-testid="session-files-panel"], [data-testid="chat-files"]',
    )
    Array.from(scope?.querySelectorAll<HTMLButtonElement>("button") ?? [])
      .find((button) => button.dataset.focusArtifact === invokerFile)
      ?.focus()
  }

  const onDialogKeyDown = (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape" && !deleting) {
      cancelDelete()
      return
    }
    if (event.key !== "Tab") return
    // Modal alertdialog owns Tab (ArchiveSessionDialog precedent): the cycle
    // wraps between Cancel and Confirm instead of escaping behind the panel.
    const focusable = Array.from(
      dialogRef.current?.querySelectorAll<HTMLElement>("button:not([disabled])") ?? [],
    )
    const first = focusable[0]
    const last = focusable[focusable.length - 1]
    if (first === undefined || last === undefined) {
      // Delete in flight: both buttons are disabled, so park Tab on the
      // dialog container instead of letting it traverse the background.
      event.preventDefault()
      dialogRef.current?.focus()
      return
    }
    const active = document.activeElement
    const index = focusable.indexOf(active as HTMLElement)
    // Index logic (the panel-trap idiom): after a failed delete the
    // parked container focus remains (index -1, not in the button set),
    // so Shift+Tab must wrap to the last button and Tab to the first —
    // neither may fall through to the background (the panel trap defers
    // to this dialog while it is up).
    if (event.shiftKey) {
      if (index <= 0) {
        event.preventDefault()
        last.focus()
      }
    } else if (index === -1 || index === focusable.length - 1) {
      event.preventDefault()
      first.focus()
    }
  }

  const confirmDelete = async () => {
    const remaining = Math.max(0, data.files.length - 1)
    // Park focus on the dialog container before the write disables both
    // buttons; disabling the focused Confirm would drop focus to <body>
    // and strand Tab/Escape outside either trap layer.
    dialogRef.current?.focus()
    if (await files.confirmDelete()) onDeleted?.(remaining)
  }

  return (
    <>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        {showHeading ? (
          <h2 className="text-xs font-semibold uppercase tracking-wide text-muted">
            {t("files.title")}
          </h2>
        ) : null}
        <div className="flex min-w-32 flex-1 items-center gap-2">
          <progress
            className="progress progress-primary h-1.5"
            value={data.quota.usedBytes}
            max={data.quota.quotaBytes}
            aria-label={t("files.quotaLabel")}
            data-testid="files-quota"
          />
          <span data-testid="files-quota-text" className="whitespace-nowrap text-xs text-muted">
            {t("files.quota", { used, total, percent })}
          </span>
        </div>
      </div>

      {deleteFailed ? (
        <div className="flex items-center gap-2">
          <ErrorBanner message={t("files.deleteFailed")} />
          <button
            type="button"
            onClick={() => files.setDeleteFailed(false)}
            className="btn btn-ghost btn-xs min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
          >
            {t("files.dismiss")}
          </button>
        </div>
      ) : null}

      <ul
        className={
          embedded ? "flex flex-col gap-0.5" : "flex max-h-40 flex-col gap-0.5 overflow-y-auto"
        }
      >
        {data.files.map((file) => (
          <li
            key={file.name}
            data-testid="chat-file"
            className="flex items-center gap-2 rounded-row px-1.5 py-1 text-sm hover:bg-hover"
          >
            <span data-testid="chat-file-name" className="min-w-0 flex-1 truncate" title={file.displayName}>
              {file.displayName}
            </span>
            {file.mime === "application/zip" ? (
              <span data-testid="chat-file-archive" className="badge badge-outline badge-sm shrink-0">
                {t("files.kind.archive")}
              </span>
            ) : null}
            <span className="badge badge-ghost badge-sm shrink-0">
              {t(file.origin === "agent" ? "files.origin.agent" : "files.origin.upload")}
            </span>
            <span className="shrink-0 text-xs text-muted" data-testid="chat-file-size">
              {formatChatFileSize(file.size, locale)}
            </span>
            <a
              href={api.chatFileDownloadUrl(sessionID, file.name)}
              download={file.displayName}
              aria-label={t("files.downloadLabel", { name: file.displayName })}
              className="link link-primary inline-flex min-h-11 shrink-0 items-center text-xs lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("files.download")}
            </a>
            <button
              type="button"
              onClick={(event) => {
                invokerRef.current = event.currentTarget
                invokerFileRef.current = file.name
                files.setDeleteFailed(false)
                files.setPendingDelete(file)
              }}
              data-focus-artifact={file.name}
              aria-label={t("files.deleteLabel", { name: file.displayName })}
              className="btn btn-ghost btn-xs min-h-11 shrink-0 lg:min-h-0 lg:pointer-coarse:min-h-11"
            >
              {t("files.delete")}
            </button>
          </li>
        ))}
      </ul>

      {pendingDelete ? (
        <div
          ref={dialogRef}
          tabIndex={-1}
          className="modal modal-open outline-none"
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="chat-file-delete-title"
          aria-describedby="chat-file-delete-body"
          onKeyDown={onDialogKeyDown}
        >
          <div className="modal-box max-w-sm">
            <div
              className={seat === null ? "" : "relative"}
              style={seat === null ? undefined : { height: `${seat}px` }}
            >
              <h3 id="chat-file-delete-title" className="break-words text-base font-semibold">
                {titleText}
              </h3>
              <p id="chat-file-delete-body" className="mt-2 break-words text-sm text-muted">
                {bodyText}
              </p>
              {seat === null ? null : (
                <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                  <RuneSurface
                    island="openchat-chat-files-delete-dialog-copy"
                    props={{ titleText, bodyText, seat }}
                    className="h-full w-full"
                  />
                </div>
              )}
            </div>
            <div className="modal-action">
              <button
                type="button"
                className="btn btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
                autoFocus
                disabled={deleting}
                onClick={cancelDelete}
              >
                {t("files.deleteCancel")}
              </button>
              <button
                type="button"
                className="btn btn-error btn-sm min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11"
                disabled={deleting}
                onClick={() => void confirmDelete()}
              >
                {t("files.deleteConfirm")}
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </>
  )
}
