import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ClipboardEvent,
  type DragEvent,
  type KeyboardEvent,
} from "react"
import type { DictationInfo } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { SendIcon, StopIcon } from "../components/icons"
import { ComposerAddMenu } from "./AddMenu"
import { AttachmentChipList } from "./AttachmentChips"
import { useAttachments } from "./useAttachments"
import { useComposerSubmit } from "./useComposerSubmit"
import { HOST_BANNER_ID } from "../components/HostStatusBanner"
import { OFFLINE_BANNER_ID } from "../components/OfflineBanner"
import { useSurfaceOrNull } from "../surface/SurfaceProvider"
import { DictationButton } from "../dictation/DictationButton"
import { DictationFeedback } from "../dictation/DictationFeedback"
import { RecordingPill } from "../dictation/RecordingPill"
import { useDictation } from "../dictation/useDictation"
import { useDictationConfig } from "../dictation/useDictationConfig"
import { useMediaQuery } from "../lib/useMediaQuery"
import { useOffline } from "../pwa/offline"
import { readDraft, writeDraft } from "./drafts"

export interface ComposerProps {
  onSend(text: string): Promise<void> | void
  onStop(): void
  running: boolean
  disabled?: boolean
  autoFocus?: boolean
  /**
   * Session id whose draft is kept in `localStorage` (spec 04: drafts persist
   * per session and survive reload). Omitted means component-local only.
   */
  draftKey?: string
  /** Explicit capability override; omitted means "read `GET /api/info`". */
  dictation?: DictationInfo | null
  /** Session that owns uploaded files; attachments are disabled without it. */
  sessionID?: string
  /** Called after an upload or a send so the file list can refetch. */
  onAttachmentsChanged?: () => void
  /**
   * A user message being edited. Setting it prefills the field; cancelling
   * restores whatever draft the composer held before the edit started.
   */
  edit?: { messageID: string; text: string } | null
  onCancelEdit?: () => void
  /**
   * External draft fill (landing suggestions): replaces the current draft
   * with `text`, persists it like typed input, and moves focus to the field
   * with the caret at the end. `nonce` identifies each request so the same
   * text can be filled again; it never sends. Omitted/null means no request.
   */
  fillRequest?: { text: string; nonce: number } | null
  /** Submit is allowed with an empty draft (pending shared files carry content). */
  canSendEmpty?: boolean
}

const MAX_HEIGHT = 8 * 24

export function Composer({
  onSend,
  onStop,
  running,
  disabled = false,
  autoFocus = false,
  draftKey,
  dictation: dictationOverride,
  sessionID,
  onAttachmentsChanged,
  edit = null,
  onCancelEdit,
  fillRequest = null,
  canSendEmpty = false,
}: ComposerProps) {
  const t = useT()
  const {
    attachments,
    uploading,
    storedNames,
    addFiles,
    remove: removeAttachment,
    clearSent,
  } = useAttachments(sessionID, () => onAttachmentsChanged?.())
  // The shell's banner explains the outage; here it only disables the send
  // path. Keep the textarea usable so the draft is not lost.
  const hostUnreachable = useSurfaceOrNull()?.hostReachable === false
  const offline = useOffline()
  const [value, setValue] = useState(() => (draftKey ? readDraft(draftKey) : ""))
  const sendButtonRef = useRef<HTMLButtonElement>(null)
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const valueRef = useRef(value)
  const caretRef = useRef<number | null>(null)
  /** Draft that was in the field when the current edit started. */
  const editState = useRef<{ messageID: string; previous: string } | null>(null)
  /** Last external fill nonce applied; a re-render with the same one is a no-op. */
  const fillNonce = useRef<number | null>(null)
  // Phones have no Enter key, so the keyboard hint describes nothing there.
  const coarsePointer = useMediaQuery("(pointer: coarse)")

  valueRef.current = value

  /** Every write goes through here so the stored draft never lags the field. */
  const updateValue = useCallback(
    (next: string) => {
      valueRef.current = next
      setValue(next)
      if (draftKey) writeDraft(draftKey, next)
    },
    [draftKey],
  )

  // Send lifecycle (C1 queued Enter, C2 attachment snapshot, C3 focus
  // restore) lives in `useComposerSubmit`; see that hook for the semantics.
  const { sending, submit, queueEnter, clearQueuedSubmit, blockedCommand } = useComposerSubmit({
    value,
    valueRef,
    updateValue,
    attachments,
    storedNames,
    clearSent,
    onSend,
    sessionID,
    uploading,
    hostUnreachable,
    offline,
    editState,
    onAttachmentsChanged,
    sendButtonRef,
    textareaRef,
    canSendEmpty,
  })

  // A route change from /c/one to /c/two reuses the composer; load that
  // session's draft instead of carrying the other chat's text over.
  useEffect(() => {
    if (!draftKey) return
    const next = readDraft(draftKey)
    valueRef.current = next
    clearQueuedSubmit()
    setValue(next)
  }, [draftKey])

  // Starting an edit saves the current draft once and prefills the message.
  // Re-rendering the same edit target must not save the prefill as the draft.
  useEffect(() => {
    if (!edit || editState.current?.messageID === edit.messageID) return
    editState.current = { messageID: edit.messageID, previous: valueRef.current }
    // Park only on change — an unchanged prefill would leave a stale park.
    if (edit.text !== valueRef.current) caretRef.current = edit.text.length
    updateValue(edit.text)
  }, [edit, updateValue])

  // The owner cleared the edit (sent, or switched chat); a later edit of the
  // same message must save a fresh draft instead of restoring a stale one.
  useEffect(() => {
    if (!edit) editState.current = null
  }, [edit])

  const cancelEdit = useCallback(() => {
    const saved = editState.current
    editState.current = null
    if (saved) updateValue(saved.previous)
    onCancelEdit?.()
  }, [onCancelEdit, updateValue])

  // External fill (landing suggestion): replace the draft through the same
  // write path as typing, then focus the field. The caret effect below
  // re-parks focus/selection after the value renders; focusing here too
  // covers filling with text the field already holds (no value change, so no
  // caret effect). Click/keyboard activation of the suggestion is the
  // invoker, so moving focus to the textarea is the action's purpose.
  useEffect(() => {
    if (!fillRequest || fillNonce.current === fillRequest.nonce) return
    fillNonce.current = fillRequest.nonce
    if (fillRequest.text !== valueRef.current) {
      caretRef.current = fillRequest.text.length
    }
    updateValue(fillRequest.text)
    const element = textareaRef.current
    if (element) {
      element.focus()
      element.setSelectionRange(fillRequest.text.length, fillRequest.text.length)
    }
  }, [fillRequest, updateValue])

  const remoteDictation = useDictationConfig(dictationOverride === undefined)
  const dictationConfig = dictationOverride === undefined ? remoteDictation : dictationOverride

  /** Inserts at the caret without sending; the draft stays editable. */
  const insertAtCaret = useCallback(
    (text: string) => {
      if (!text) return
      const element = textareaRef.current
      const current = valueRef.current
      const start = element?.selectionStart ?? current.length
      const end = element?.selectionEnd ?? start
      const next = current.slice(0, start) + text + current.slice(end)
      caretRef.current = start + text.length
      updateValue(next)
    },
    [updateValue],
  )

  const dictation = useDictation({
    config: dictationConfig,
    // Auto-detect: the UI locale is not the spoken language and made German
    // recordings be transcribed as English. An explicit tag still wins.
    language: "",
    onTranscript: insertAtCaret,
  })

  useEffect(() => {
    const element = textareaRef.current
    if (!element) return
    element.style.height = "auto"
    if (element.scrollHeight > 0) {
      element.style.height = `${Math.min(element.scrollHeight, MAX_HEIGHT)}px`
    }
  }, [value])

  // A transcript keeps the composer focused and leaves the caret after the text.
  useEffect(() => {
    const position = caretRef.current
    if (position === null) return
    caretRef.current = null
    const element = textareaRef.current
    if (!element) return
    element.focus()
    element.setSelectionRange(position, position)
  }, [value])

  const handleChange = (event: ChangeEvent<HTMLTextAreaElement>) => {
    updateValue(event.target.value)
  }

  const handleDrop = (event: DragEvent<HTMLDivElement>) => {
    if (disabled || uploading || event.dataTransfer.files.length === 0) return
    event.preventDefault()
    addFiles(Array.from(event.dataTransfer.files))
  }

  const handlePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const items = Array.from(event.clipboardData?.items ?? [])
    const files = items.flatMap((item) => {
      if (item.kind !== "file") return []
      const file = item.getAsFile()
      return file ? [file] : []
    })
    if (files.length === 0 || disabled || uploading) return
    event.preventDefault()
    addFiles(files)
  }

  const handleKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key !== "Enter" || event.shiftKey) return
    if (event.nativeEvent.isComposing) return
    // While the host is down Enter edits the draft (a newline) instead of
    // firing a request that cannot succeed. Offline disables the field itself.
    if (hostUnreachable || offline) return
    event.preventDefault()
    // C1: during the POST window, queue the intent instead of dropping it;
    // the hook's settle effect submits it if the draft is unchanged.
    if (sending) {
      queueEnter()
      return
    }
    void submit()
  }

  const recording = dictation.status === "recording" || dictation.status === "requesting"
  // During a run Stop is the one primary action; queueing a turn stays a
  // secondary affordance and only shows when there is something to queue.
  const canSubmit = value.trim().length > 0 || canSendEmpty

  return (
    <div
      data-testid="composer-dropzone"
      onDragOver={(event) => event.preventDefault()}
      onDrop={handleDrop}
      className="w-full"
    >
      {recording ? (
        <RecordingPill
          elapsedMs={dictation.elapsedMs}
          level={dictation.level}
          requesting={dictation.status === "requesting"}
          onStop={dictation.stop}
          onCancel={dictation.cancel}
        />
      ) : null}
      {edit ? (
        <div
          data-testid="composer-editing"
          className="mb-1.5 flex flex-wrap items-center gap-2 px-2 text-xs text-muted"
        >
          <span>{t("composer.editing")}</span>
          <button
            type="button"
            data-testid="composer-edit-cancel"
            onClick={cancelEdit}
            className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
          >
            {t("composer.cancelEdit")}
          </button>
        </div>
      ) : null}
      <div className="flex flex-col gap-2 rounded-composer border border-strong bg-surface ps-4 pe-2 py-2 focus-within:border-focus-ring sm:flex-row sm:items-end">
        <textarea
          ref={textareaRef}
          data-testid="composer"
          value={value}
          onChange={handleChange}
          onKeyDown={handleKeyDown}
          onPaste={handlePaste}
          rows={1}
          autoFocus={autoFocus}
          disabled={disabled || offline}
          aria-label={t("composer.label")}
          placeholder={t("composer.placeholder")}
          className="max-h-48 min-h-9 w-full min-w-0 resize-none bg-transparent py-1.5 text-base leading-6 text-base-content outline-none placeholder:text-muted sm:w-auto sm:flex-1"
        />
        <div
          data-testid="composer-actions"
          className={`flex w-full items-center justify-end gap-1 sm:w-auto ${
            // Phones need full 44px targets; the child selector also covers the
            // attachment and dictation buttons that own their own classes.
            coarsePointer ? "min-h-11 [&>button]:min-h-11 [&>button]:min-w-11" : ""
          }`}
        >
          {sessionID ? <ComposerAddMenu onPick={addFiles} coarse={coarsePointer} /> : null}
          {dictation.enabled ? <DictationButton dictation={dictation} /> : null}
          {running && !canSubmit ? null : (
            <button
              ref={sendButtonRef}
              type="button"
              data-testid="send"
              onClick={() => void submit()}
              disabled={
                disabled || offline || hostUnreachable || uploading || sending ||
                (value.trim().length === 0 && !canSendEmpty)
              }
              aria-describedby={
                offline
                  ? `${OFFLINE_BANNER_ID} offline-composer-hint`
                  : hostUnreachable
                    ? HOST_BANNER_ID
                    : undefined
              }
              aria-label={t("composer.send")}
              title={
                offline
                  ? t("offline.title")
                  : hostUnreachable
                    ? t("host.unreachable")
                    : t("composer.send")
              }
              className={`btn ${running ? "btn-ghost" : "btn-primary"} btn-circle ${coarsePointer ? "min-h-11 min-w-11" : ""}`}
            >
              {sending ? (
                <span className="loading loading-spinner loading-sm" aria-hidden="true" />
              ) : (
                <SendIcon className="size-5" />
              )}
            </button>
          )}
          {running ? (
            <button
              type="button"
              data-testid="stop"
              onClick={onStop}
              aria-label={t("composer.stop")}
              title={t("composer.stop")}
              className={`btn btn-primary btn-circle ${coarsePointer ? "min-h-11 min-w-11" : ""}`}
            >
              <StopIcon className="size-5" />
            </button>
          ) : null}
        </div>
      </div>
      {offline ? (
        <p id="offline-composer-hint" className="px-2 pt-1.5 text-xs text-error">
          {t("offline.composerHint")}
        </p>
      ) : null}
      {blockedCommand ? (
        <p data-testid="composer-command-hint" className="px-2 pt-1.5 text-xs text-error">
          {t("composer.commandUnavailable", { command: `/${blockedCommand}` })}
        </p>
      ) : null}
      {sessionID && attachments.length > 0 ? (
        <AttachmentChipList attachments={attachments} onRemove={removeAttachment} />
      ) : null}
      {dictation.enabled ? <DictationFeedback dictation={dictation} /> : null}
      {coarsePointer ? null : (
        <p className="px-2 pt-1.5 text-xs text-muted">{t("composer.hint")}</p>
      )}
    </div>
  )
}
