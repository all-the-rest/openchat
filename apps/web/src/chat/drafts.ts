/**
 * Chat drafts (spec 13: switching surfaces must not lose a prompt; doc 50).
 *
 * Drafts are plain text keyed by session id. They persist in `localStorage`
 * across reloads and tab re-opening in the same browser profile. Legacy
 * `sessionStorage` values are read as a fallback and migrated on first read.
 * Injected storage helpers operate on that store only.
 */
import {
  draftStorageKey,
  localDraftStorage,
  sessionDraftStorage,
} from "./draftStorage"

export {
  DRAFT_PREFIX,
  NEW_DRAFT_KEY,
  draftStorageKey,
} from "./draftStorage"

function readRaw(storage: Storage | null, key: string): string | null {
  if (!storage) return null
  try {
    return storage.getItem(key)
  } catch {
    return null
  }
}

function removeItemQuietly(storage: Storage | null, key: string): void {
  if (!storage) return
  try {
    storage.removeItem(key)
  } catch {
    // Best effort cleanup; the composer state is still correct in memory.
  }
}

function readDefaultDraft(sessionID: string): string {
  const key = draftStorageKey(sessionID)
  const local = localDraftStorage()
  const stored = readRaw(local, key)
  if (stored !== null) {
    removeItemQuietly(sessionDraftStorage(), key)
    return stored
  }

  const session = sessionDraftStorage()
  const legacy = readRaw(session, key)
  if (legacy === null) return ""
  if (legacy.length === 0) {
    removeItemQuietly(session, key)
    return ""
  }

  if (local) {
    try {
      local.setItem(key, legacy)
      removeItemQuietly(session, key)
    } catch {
      // Keep the legacy copy so the text survives while local writes fail.
    }
  }
  return legacy
}

function writeDefaultDraft(sessionID: string, text: string): void {
  const key = draftStorageKey(sessionID)
  if (text.length === 0) {
    removeItemQuietly(localDraftStorage(), key)
    removeItemQuietly(sessionDraftStorage(), key)
    return
  }

  const local = localDraftStorage()
  if (local) {
    try {
      local.setItem(key, text)
      removeItemQuietly(sessionDraftStorage(), key)
      return
    } catch {
      // Do not let a stale local value shadow the session fallback below.
      removeItemQuietly(local, key)
    }
  }

  const session = sessionDraftStorage()
  if (!session) return
  try {
    session.setItem(key, text)
  } catch {
    // Storage is best effort; the composer keeps its in-memory value.
  }
}

export function readDraft(
  sessionID: string,
  storage?: Storage | null,
): string {
  if (!sessionID) return ""
  if (storage === undefined) return readDefaultDraft(sessionID)
  return readRaw(storage, draftStorageKey(sessionID)) ?? ""
}

/** An empty draft removes the entry instead of storing an empty string. */
export function writeDraft(
  sessionID: string,
  text: string,
  storage?: Storage | null,
): void {
  if (!sessionID) return
  if (storage === undefined) {
    writeDefaultDraft(sessionID, text)
    return
  }
  if (storage === null) return

  const key = draftStorageKey(sessionID)
  if (text.length === 0) {
    removeItemQuietly(storage, key)
    return
  }
  try {
    storage.setItem(key, text)
  } catch {
    // Storage is best effort; the composer keeps its in-memory value.
  }
}

export function clearDraft(
  sessionID: string,
  storage?: Storage | null,
): void {
  writeDraft(sessionID, "", storage)
}
