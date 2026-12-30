/**
 * Per-account browser storage (#94, slice D).
 *
 * A shared browser must never show one account's drafts, preferences or
 * caches to another. Once a user is signed in, every key written through
 * `scopedStorage` carries that user's namespace. Before sign-in (the login
 * screen) and in tests without a scope the key stays unchanged, so nothing
 * that runs signed out breaks. `bootNative` seeds the scope from the last
 * signed-in user so the first paint already reads the right namespace; the
 * scope is a UX isolation, not a security boundary - the session cookie
 * still gates every API call.
 *
 * One-time migration: the first super-admin to sign in after the upgrade
 * inherits the legacy global keys and they are removed. A regular account
 * signing in first leaves them untouched - they are not that account's data -
 * so the admin can still claim them later. The login prefill
 * (`openchat.lastUser`) is device state and stays global.
 */
import { LAST_USER_KEY } from "../auth/last-user"

let scope: string | null = null

const NAMESPACE = "openchat.user:"
const MIGRATION_MARKER = "openchat.storage-migrated"

export function setStorageScope(user: string | null): void {
  scope = user
}

/** The namespaced key, or the plain key while signed out. */
export function scopedKey(key: string): string {
  return scope === null ? key : `${NAMESPACE}${scope}:${key}`
}

/** Keys of the current scope in `backing`, without the prefix (never another account's). */
function scopedKeys(backing: Storage): Array<[stored: string, plain: string]> {
  const prefix = scope === null ? null : `${NAMESPACE}${scope}:`
  const rows: Array<[string, string]> = []
  for (const key of Object.keys(backing)) {
    if (prefix === null) {
      if (!key.startsWith(NAMESPACE)) rows.push([key, key])
    } else if (key.startsWith(prefix)) {
      rows.push([key, key.slice(prefix.length)])
    }
  }
  return rows
}

/**
 * A `Storage` over `resolve()` that only ever sees the current scope.
 * `clear()` removes this user's keys, never the whole origin, and
 * `key`/`length` never enumerate another account's entries. The backing store
 * is resolved lazily so importing this module stays SSR-safe.
 */
export function createScopedStorage(resolve: () => Storage): Storage {
  return {
    get length() {
      return scopedKeys(resolve()).length
    },
    key(index: number) {
      return scopedKeys(resolve())[index]?.[1] ?? null
    },
    // Errors propagate exactly as the raw Storage does: callers that fall back
    // to sessionStorage or degrade quietly already handle them.
    getItem(key: string): string | null {
      return resolve().getItem(scopedKey(key))
    },
    setItem(key: string, value: string): void {
      resolve().setItem(scopedKey(key), value)
    },
    removeItem(key: string): void {
      resolve().removeItem(scopedKey(key))
    },
    clear(): void {
      const backing = resolve()
      for (const [stored] of scopedKeys(backing)) backing.removeItem(stored)
    },
  }
}

export const scopedStorage: Storage = createScopedStorage(() => window.localStorage)

/**
 * Moves every key of one account namespace to another backing store's
 * namespace, e.g. after an email rename. Data already under the destination is
 * newer (written after the rename) and wins; the orphaned source copy is
 * removed either way, so a rename never leaves two namespaces behind.
 */
function moveNamespace(backing: Storage, from: string, to: string): void {
  const source = `${NAMESPACE}${from}:`
  const destination = `${NAMESPACE}${to}:`
  const moved: Array<[stored: string, plain: string]> = []
  for (const key of Object.keys(backing)) {
    if (key.startsWith(source)) moved.push([key, key.slice(source.length)])
  }
  for (const [stored, plain] of moved) {
    const value = backing.getItem(stored)
    if (value === null) continue
    const target = `${destination}${plain}`
    if (backing.getItem(target) === null) backing.setItem(target, value)
    backing.removeItem(stored)
  }
}

/**
 * Email-rename migration: the namespace key is the normalized login email, so
 * a renamed account would otherwise orphan its drafts, preferences and caches.
 * The caller that performs the rename passes the old and new identity; both
 * stores are moved (drafts fall back to sessionStorage) and the live scope
 * follows when it was the renamed account. A blocked store leaves the old
 * namespace in place.
 */
export function renameStorageScope(from: string, to: string): void {
  if (!from || !to || from === to) return
  try {
    moveNamespace(window.localStorage, from, to)
    // The login prefill is device state, but it must point at the renamed
    // account or the first paint after a reload reads the old namespace.
    if (window.localStorage.getItem(LAST_USER_KEY) === from) {
      window.localStorage.setItem(LAST_USER_KEY, to)
    }
    moveNamespace(window.sessionStorage, from, to)
  } catch {
    // Best effort like every other browser-storage write.
  } finally {
    if (scope === from) scope = to
  }
}

/**
 * Moves the pre-upgrade global keys into the current (super-admin) namespace
 * once. Guarded by a marker in the same namespace, so a later sign-in by the
 * admin repeats nothing and another account never inherits the rows.
 */
export function migrateLegacyStorage(): void {
  if (scope === null) return
  try {
    if (window.localStorage.getItem(scopedKey(MIGRATION_MARKER)) !== null) return
    for (const key of Object.keys(window.localStorage)) {
      if (key.startsWith(NAMESPACE) || key === LAST_USER_KEY) continue
      const value = window.localStorage.getItem(key)
      if (value !== null && window.localStorage.getItem(scopedKey(key)) === null) {
        window.localStorage.setItem(scopedKey(key), value)
      }
      window.localStorage.removeItem(key)
    }
    window.localStorage.setItem(scopedKey(MIGRATION_MARKER), "1")
  } catch {
    // A blocked store leaves the legacy rows in place; nothing is lost.
  }
}
