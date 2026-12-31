/**
 * One-shot composer fills (#89 slice C). A Companion pet dialog can seed the
 * conversation composer with an owner-editable prompt; the text is never sent
 * automatically. The request is held until the matching session's composer has
 * rendered it, and the draft is written first so a gated or unmounted composer
 * still shows the text when it opens.
 */
import { useSyncExternalStore } from "react"
import { readDraft, writeDraft } from "./drafts"

export interface ComposerFill {
  /** Only this session's composer may render the request. */
  sessionID: string
  text: string
  nonce: number
}

let current: ComposerFill | null = null
let nextNonce = 1
const listeners = new Set<() => void>()

function publish(next: ComposerFill | null): void {
  current = next
  for (const listener of listeners) listener()
}

/**
 * Seeds `sessionID`'s stored draft and asks its mounted composer to show it.
 * An existing unsent draft is kept: the seed is appended below it instead of
 * replacing the owner's text. Never creates a message: sending stays the
 * owner's action.
 */
export function requestComposerFill(sessionID: string, text: string): void {
  if (!sessionID) return
  const existing = readDraft(sessionID)
  requestComposerText(sessionID, existing ? `${existing}\n\n${text}` : text)
}

/**
 * Replaces `sessionID`'s draft with already-composed text and asks its mounted
 * composer to show it. The caller owns the merge (e.g. an idempotent insert);
 * this function never guesses intent from the previous draft.
 */
export function requestComposerText(sessionID: string, text: string): void {
  if (!sessionID) return
  writeDraft(sessionID, text)
  publish({ sessionID, text, nonce: nextNonce++ })
}

/** Drops an applied request so a remount cannot re-apply it over later edits. */
export function consumeComposerFill(nonce: number): void {
  if (current?.nonce === nonce) publish(null)
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

const snapshot = (): ComposerFill | null => current

/** The pending fill for this session; another session's request is ignored. */
export function useComposerFill(sessionID: string): ComposerFill | null {
  const fill = useSyncExternalStore(subscribe, snapshot, snapshot)
  return fill && fill.sessionID === sessionID ? fill : null
}
