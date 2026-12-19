import { scopedStorage } from "../storage/scope"

/**
 * Draft storage keys and default browser stores (spec 13: switching surfaces
 * must not lose a prompt; doc 50: persistence across reload/reopen).
 *
 * Drafts are plain text in `localStorage` keyed by session id. The previous
 * build stored them in `sessionStorage`; reads lazily migrate those values.
 */
export const DRAFT_PREFIX = "openchat.draft."

/**
 * Draft key for the landing page, which has no session yet. Its stored entry is
 * `openchat.draft.new` and is cleared as soon as the session is created.
 */
export const NEW_DRAFT_KEY = "new"

export function draftStorageKey(sessionID: string): string {
  return `${DRAFT_PREFIX}${sessionID}`
}

export function localDraftStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return scopedStorage
  } catch {
    return null
  }
}

export function sessionDraftStorage(): Storage | null {
  if (typeof window === "undefined") return null
  try {
    return window.sessionStorage
  } catch {
    return null
  }
}
