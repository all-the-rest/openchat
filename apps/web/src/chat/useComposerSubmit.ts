import { useCallback, useEffect, useLayoutEffect, useRef, useState, type RefObject } from "react"
import { withAttachmentReferences } from "./attachment-ref"
import type { Attachment } from "./useAttachments"
import { scopedKey } from "../storage/scope"
import { getOfflineSnapshot } from "../pwa/offline"

interface ComposerSubmitOptions {
  value: string
  valueRef: RefObject<string>
  updateValue: (next: string) => void
  attachments: readonly Attachment[]
  storedNames: readonly string[]
  clearSent: (sentIDs: ReadonlySet<number>) => void
  onSend: (text: string) => Promise<void> | void
  sessionID?: string
  draftKey?: string
  uploading: boolean
  hostUnreachable: boolean
  offline: boolean
  editState: { current: { messageID: string; previous: string } | null }
  onAttachmentsChanged?: () => void
  sendButtonRef: RefObject<HTMLButtonElement | null>
  textareaRef: RefObject<HTMLTextAreaElement | null>
  /** An empty draft may still submit (the landing page's pending shared files). */
  canSendEmpty?: boolean
}

/**
 * The composer's send lifecycle (C1–C3), split from `Composer.tsx` so the
 * component stays within the file-length budget:
 *
 * - C1: Enter during the POST window records the draft it saw instead of
 *   dropping the submit intent (the keydown is still swallowed, so no
 *   newline appears). On settle the intent submits only when the draft
 *   still equals that snapshot — an unchanged draft was just sent (success
 *   cleared it) or edited since, so resubmitting it would duplicate or
 *   guess. A failed send drops the intent (no auto-retry).
 * - C2: `submit` snapshots the ready attachment chips it carries;
 *   `clearSent` removes only those, so chips added during flight survive.
 * - C3: a button-triggered send disables the focused send button in flight,
 *   which drops focus to <body>. On failure focus returns to the button —
 *   displaced-only, never stealing focus the owner moved elsewhere. On
 *   success it returns to the textarea instead (the send button is disabled
 *   by the cleared draft and cannot take focus): the same end state as the
 *   Enter path, where the field keeps focus throughout.
 */
export function useComposerSubmit(options: ComposerSubmitOptions) {
  const {
    value,
    valueRef,
    updateValue,
    attachments,
    storedNames,
    clearSent,
    onSend,
    sessionID,
    draftKey,
    uploading,
    hostUnreachable,
    offline,
    editState,
    onAttachmentsChanged,
    sendButtonRef,
    textareaRef,
    canSendEmpty = false,
  } = options
  const [sending, setSending] = useState(false)
  const [queuedSubmit, setQueuedSubmit] = useState<string | null>(null)
  /** A slash command the composer refuses to send, with a visible hint (#194). */
  const [blockedCommand, setBlockedCommand] = useState<string | null>(null)
  const restoreSendFocus = useRef(false)
  const restoreTextareaFocus = useRef(false)
  const accountScope = scopedKey("openchat.composer")
  const generation = useRef(0)
  useLayoutEffect(() => {
    generation.current += 1
    setSending(false)
    setQueuedSubmit(null)
    restoreSendFocus.current = false
    restoreTextareaFocus.current = false
    return () => { generation.current += 1 }
  }, [accountScope, draftKey, sessionID])


  const clearQueuedSubmit = useCallback(() => {
    setQueuedSubmit(null)
  }, [])

  // The hint belongs to the draft it described: editing clears it.
  useEffect(() => {
    setBlockedCommand(null)
  }, [value])

  /** C1: record the intent Enter pressed during the POST window. */
  const queueEnter = useCallback(() => {
    const current = valueRef.current
    if (current !== null && current.trim().length > 0) setQueuedSubmit(current)
  }, [valueRef])

  const submit = useCallback(async () => {
    if (hostUnreachable || offline || getOfflineSnapshot() || uploading) return
    const text = value.trim()
    if (sending || (!text && !canSendEmpty)) return
    // #194: `/goal` would reach the backend as a command and change goal state
    // that OpenChat cannot show or control yet, so refuse it with a hint
    // instead of setting an invisible goal. An escaped `//goal` stays text.
    const command = /^\/([a-z0-9_-]+)(?:\s|$)/i.exec(text)?.[1]?.toLowerCase()
    if (command === "goal") {
      setBlockedCommand("goal")
      return
    }
    setBlockedCommand(null)
    const submittedValue = value
    // C2: snapshot the ready chips this send carries; chips added during the
    // flight are not in the set and survive the settle sweep.
    const sentAttachmentIDs = new Set(
      attachments.filter((item) => item.status === "ready").map((item) => item.id),
    )
    const sendHadFocus = document.activeElement === sendButtonRef.current
    const started = generation.current
    const stillCurrent = () => generation.current === started && scopedKey("openchat.composer") === accountScope
    setSending(true)
    try {
      await onSend(withAttachmentReferences(text, sessionID ?? "", storedNames))
      if (!stillCurrent()) return
      // Sent: draft and chips are consumed; failure keeps both. Only the
      // exact sent text is cleared — a draft typed in flight is newer.
      editState.current = null
      if (valueRef.current === submittedValue) updateValue("")
      clearSent(sentAttachmentIDs)
      onAttachmentsChanged?.()
      // C3 success settle: a button-triggered send displaced focus to <body>
      // and the cleared draft disables the button, so the field takes focus
      // (the Enter path's end state), displaced-only.
      if (sendHadFocus) restoreTextareaFocus.current = true
    } catch {
      if (!stillCurrent()) return
      // Keep the draft so a failed request never loses the prompt. A queued
      // Enter intent (C1) is dropped, never auto-retried: the owner presses
      // Enter again with the preserved draft in view.
      setQueuedSubmit(null)
      if (sendHadFocus) restoreSendFocus.current = true
    } finally {
      if (stillCurrent()) setSending(false)
    }
  }, [
    hostUnreachable,
    offline,
    uploading,
    value,
    sending,
    attachments,
    onSend,
    updateValue,
    sessionID,
    storedNames,
    clearSent,
    onAttachmentsChanged,
    valueRef,
    editState,
    sendButtonRef,
    textareaRef,
    canSendEmpty,
    accountScope,
  ])

  // C1 settle: a queued Enter intent submits once the POST window closes,
  // but only when the draft is still exactly what the owner pressed Enter on.
  useEffect(() => {
    if (sending || queuedSubmit === null) return
    const intent = queuedSubmit
    setQueuedSubmit(null)
    if (valueRef.current !== intent) return
    void submit()
  }, [sending, queuedSubmit, submit, valueRef])

  // C3 settle: on failure restore the send button's focus, on success the
  // textarea's — each only when the in-flight disable displaced focus to
  // <body>; focus moved elsewhere in the meantime is the owner's.
  useEffect(() => {
    if (sending) return
    const active = document.activeElement
    const displaced = active === document.body || active === null
    if (restoreTextareaFocus.current) {
      restoreTextareaFocus.current = false
      restoreSendFocus.current = false
      // The cleared draft disables the send button; a browser drops its
      // focus to <body>, but a batched commit can leave it on the disabled
      // button (jsdom) — that still counts as displaced, never a steal.
      if (displaced || active === sendButtonRef.current) textareaRef.current?.focus()
      return
    }
    if (!restoreSendFocus.current) return
    restoreSendFocus.current = false
    if (displaced) sendButtonRef.current?.focus()
  }, [sending, sendButtonRef, textareaRef])

  return { sending, submit, queueEnter, clearQueuedSubmit, blockedCommand }
}
