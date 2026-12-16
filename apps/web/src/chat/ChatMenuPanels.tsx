import { useId, type MouseEvent, type RefObject } from "react"
import { ArchiveIcon, DownloadIcon, PauseIcon, PinIcon, PlayIcon, TrashIcon } from "../components/icons"
import type { MessageKey } from "../i18n"
import { useT } from "../i18n/provider"

/**
 * The inline panels and action list of `ChatMenu`, split out so the menu's
 * focus/close logic stays in one file. Destructive actions (archive, delete)
 * are separated at the end by a rule plus icon+text, never colour alone.
 */

export const ITEM =
  "flex min-h-9 w-full items-center gap-2 rounded-row px-2.5 py-1.5 text-start text-sm text-secondary hover:bg-hover focus-visible:bg-hover pointer-coarse:min-h-11"

export function RenamePanel({
  draft,
  setDraft,
  busy,
  failed,
  inputID,
  inputRef,
  onSubmit,
  onCancel,
}: {
  draft: string
  setDraft: (value: string) => void
  busy: boolean
  failed: boolean
  inputID: string
  inputRef: RefObject<HTMLInputElement | null>
  onSubmit: (event: { preventDefault(): void }) => void
  onCancel: () => void
}) {
  const t = useT()
  return (
    <form role="none" onSubmit={onSubmit} data-testid="chat-rename-form" className="p-1">
      <label htmlFor={inputID} className="block text-xs text-muted">
        {t("chat.renameLabel")}
      </label>
      <input
        id={inputID}
        ref={inputRef}
        type="text"
        value={draft}
        maxLength={120}
        disabled={busy}
        onChange={(event) => setDraft(event.target.value)}
        className="mt-1 w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm pointer-coarse:min-h-11"
      />
      {failed ? (
        <p role="alert" className="mt-1 text-xs text-error">
          {t("chat.renameFailed")}
        </p>
      ) : null}
      <div className="mt-2 flex gap-1">
        <button
          type="submit"
          data-testid="chat-rename-save"
          disabled={busy || draft.trim().length === 0}
          className="btn btn-primary btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.renameSave")}
        </button>
        <button
          type="button"
          data-testid="chat-rename-cancel"
          disabled={busy}
          onClick={onCancel}
          className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.renameCancel")}
        </button>
      </div>
    </form>
  )
}

export function DeleteConfirmPanel({
  title,
  busy,
  failed,
  cancelRef,
  onConfirm,
  onCancel,
}: {
  title: string
  busy: boolean
  failed: boolean
  cancelRef: RefObject<HTMLButtonElement | null>
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useT()
  return (
    <div role="none" data-testid="chat-delete-confirm" className="p-1">
      <p className="text-xs">{t("chat.deleteQuestion")}</p>
      <p className="mt-1 truncate text-xs text-muted">{title}</p>
      {failed ? (
        <p role="alert" className="mt-1 text-xs text-error">
          {t("chat.deleteFailed")}
        </p>
      ) : null}
      <div className="mt-2 flex gap-1">
        <button
          type="button"
          data-testid="chat-delete-confirm-button"
          disabled={busy}
          onClick={onConfirm}
          className="btn btn-error btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.deleteConfirm")}
        </button>
        <button
          type="button"
          ref={cancelRef}
          data-testid="chat-delete-cancel"
          disabled={busy}
          onClick={onCancel}
          className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.deleteCancel")}
        </button>
      </div>
    </div>
  )
}

/**
 * Pause confirmation (#73): not destructive, so no error styling — but it
 * spells out the verified host semantics (this chat's run stops and new
 * messages are refused; delegated subagent chats and schedules keep
 * running) before anything is sent.
 */
export function PauseConfirmPanel({
  busy,
  failed,
  retryAfter,
  cancelRef,
  onConfirm,
  onCancel,
}: {
  busy: boolean
  failed: boolean
  /** `Retry-After` seconds of a throttled pause attempt (#73 fix round). */
  retryAfter?: number
  cancelRef: RefObject<HTMLButtonElement | null>
  onConfirm: () => void
  onCancel: () => void
}) {
  const t = useT()
  const titleID = useId()
  const bodyID = useId()
  return (
    <div
      role="group"
      aria-labelledby={titleID}
      aria-describedby={bodyID}
      data-testid="chat-pause-confirm"
      className="p-1"
    >
      <p id={titleID} className="text-xs font-medium">{t("chat.pauseTitle")}</p>
      <p id={bodyID} className="mt-1 text-xs text-muted">{t("chat.pauseBody")}</p>
      {failed ? (
        <p role="alert" className="mt-1 text-xs text-error">
          {retryAfter !== undefined
            ? t("api.tooManySeconds", { seconds: retryAfter })
            : t("chat.pauseFailed")}
        </p>
      ) : null}
      <div className="mt-2 flex gap-1">
        <button
          type="button"
          data-testid="chat-pause-confirm-button"
          disabled={busy}
          onClick={onConfirm}
          className="btn btn-primary btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.pause")}
        </button>
        <button
          type="button"
          data-testid="chat-pause-cancel"
          disabled={busy}
          ref={cancelRef}
          onClick={onCancel}
          className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
        >
          {t("chat.pauseCancel")}
        </button>
      </div>
    </div>
  )
}

export function MenuItems({
  showRename,
  showPin,
  pinned,
  busy,
  flagFailure,
  flagRetryAfter,
  showCompact,
  compactDisabled,
  showUnarchive,
  showArchive,
  showDelete,
  showPause,
  paused,
  onRename,
  onTogglePin,
  onCompact,
  onDownload,
  onUnarchive,
  onArchive,
  onDelete,
  onPause,
  onResume,
}: {
  showRename: boolean
  showPin: boolean
  pinned: boolean
  busy: boolean
  flagFailure: MessageKey | null
  /** `Retry-After` seconds when the failed flag write was throttled (429). */
  flagRetryAfter?: number
  showCompact: boolean
  compactDisabled: boolean
  showUnarchive: boolean
  showArchive: boolean
  showDelete: boolean
  /** Pause is a normal (non-destructive) action; hidden on hosts without it. */
  showPause: boolean
  paused: boolean
  onRename: () => void
  onTogglePin: () => void
  onCompact: () => void
  onDownload: () => void
  onUnarchive: () => void
  onArchive: () => void
  onDelete: () => void
  onPause: (event: MouseEvent<HTMLButtonElement>) => void
  onResume: () => void
}) {
  const t = useT()
  return (
    <>
      {showRename ? (
        <button type="button" role="menuitem" data-testid="chat-rename" onClick={onRename} className={ITEM}>
          {t("chat.rename")}
        </button>
      ) : null}
      {showPin ? (
        <button
          type="button"
          role="menuitem"
          data-testid="chat-pin"
          disabled={busy}
          onClick={onTogglePin}
          className={ITEM}
        >
          <PinIcon className="size-4 shrink-0" />
          {pinned ? t("chat.unpin") : t("chat.pin")}
        </button>
      ) : null}
      {flagFailure ? (
        <p role="alert" className="px-2 py-1 text-xs text-error">
          {flagRetryAfter !== undefined
            ? t("api.tooManySeconds", { seconds: flagRetryAfter })
            : t(flagFailure)}
        </p>
      ) : null}
      {showCompact ? (
        <button
          type="button"
          role="menuitem"
          data-testid="compact-now"
          disabled={compactDisabled}
          title={t("chat.compactNowHint")}
          onClick={onCompact}
          className={ITEM}
        >
          {t("chat.compactNow")}
        </button>
      ) : null}
      <button
        type="button"
        role="menuitem"
        data-testid="chat-download"
        onClick={onDownload}
        className={ITEM}
      >
        <DownloadIcon className="size-4 shrink-0" />
        {t("chat.download")}
      </button>
      {showPause ? (
        paused ? (
          <button
            type="button"
            role="menuitem"
            data-testid="chat-resume"
            disabled={busy}
            onClick={onResume}
            className={ITEM}
          >
            <PlayIcon className="size-4 shrink-0" />
            {t("chat.resume")}
          </button>
        ) : (
          <button
            type="button"
            role="menuitem"
            data-testid="chat-pause"
            disabled={busy}
            onClick={onPause}
            className={ITEM}
          >
            <PauseIcon className="size-4 shrink-0" />
            {t("chat.pause")}
          </button>
        )
      ) : null}
      {showUnarchive ? (
        <button
          type="button"
          role="menuitem"
          data-testid="chat-unarchive"
          disabled={busy}
          onClick={onUnarchive}
          className={ITEM}
        >
          <ArchiveIcon className="size-4 shrink-0" />
          {t("session.unarchive")}
        </button>
      ) : null}
      {showArchive || showDelete ? (
        <div aria-hidden="true" className="mx-1 my-1.5 border-t border-subtle" />
      ) : null}
      {showArchive ? (
        <button
          type="button"
          role="menuitem"
          data-testid="chat-archive"
          disabled={busy}
          onClick={onArchive}
          className={ITEM}
        >
          <ArchiveIcon className="size-4 shrink-0" />
          {t("chat.archive")}
        </button>
      ) : null}
      {showDelete ? (
        <button
          type="button"
          role="menuitem"
          data-testid="chat-delete"
          onClick={onDelete}
          className={ITEM}
        >
          <TrashIcon className="size-4 shrink-0" />
          {t("chat.delete")}
        </button>
      ) : null}
    </>
  )
}
