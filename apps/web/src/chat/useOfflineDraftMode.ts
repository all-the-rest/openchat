import { useEffect, useRef } from "react"
import { useAuthOrNull } from "../auth/provider"
import { scopedKey } from "../storage/scope"
import { draftStorageKey } from "./drafts"

/** Only an already authenticated, mounted chat may edit a local offline draft.
 * A remembered display name from an offline boot is not an authenticated role.
 * The scope check is repeated at the write, never only in render. */
export function useOfflineDraftMode(draftKey?: string, sessionID?: string, offline = false, text = "") {
  const auth = useAuthOrNull()
  const account = useRef(auth?.user)
  const key = draftKey && draftStorageKey(draftKey)
  const stillScoped = () => !!key && !!auth?.user && account.current === auth.user &&
    auth.status === "authenticated" && !!auth.role && draftKey === sessionID &&
    scopedKey(key) === `openchat.user:${auth.user}:${key}`
  const livePending = useRef<string | null>(null)
  const marker = stillScoped() && draftKey ? scopedKey(`openchat.offlineDraftPending.${draftKey}`) : null
  let pending = marker !== null && livePending.current === marker
  try { if (marker && window.localStorage.getItem(marker) === "1") pending = true } catch { /* tab-local status only */ }
  useEffect(() => {
    if (!key || !marker || !stillScoped()) return
    if (!text) {
      try {
        if (window.localStorage.getItem(scopedKey(key)) === null && window.sessionStorage.getItem(scopedKey(key)) === null) {
          window.localStorage.removeItem(marker)
          if (livePending.current === marker) livePending.current = null
        }
      } catch { /* keep marker until a clear can be verified */ }
      return
    }
    if (!offline) return
    livePending.current = marker
    try {
      if (window.localStorage.getItem(scopedKey(key)) === text) window.localStorage.setItem(marker, "1")
    } catch { /* existing draft warning describes persistence failure */ }
  }, [key, marker, offline, text])
  return {
    allowed: stillScoped(),
    pending,
    stillScoped,
    discard(text: string): boolean {
      if (!key || !stillScoped()) return false
      try {
        const scoped = scopedKey(key)
        const local = window.localStorage.getItem(scoped)
        const session = window.sessionStorage.getItem(scoped)
        // Do not knowingly discard a newer draft from another tab.
        if ((local !== null && local !== text) || (session !== null && session !== text)) return false
        window.localStorage.removeItem(scoped)
        window.sessionStorage.removeItem(scoped)
        return stillScoped() && window.localStorage.getItem(scoped) === null &&
          window.sessionStorage.getItem(scoped) === null
      } catch { return false }
    },
    savedLocally(text: string): boolean {
      if (!key || !stillScoped()) return false
      try {
        const local = window.localStorage.getItem(scopedKey(key))
        if (text) return local === text
        return local === null && window.sessionStorage.getItem(scopedKey(key)) === null
      } catch { return false }
    },
  }
}
