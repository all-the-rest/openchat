import { useRef } from "react"
import { useAuthOrNull } from "../auth/provider"
import { scopedKey } from "../storage/scope"
import { draftStorageKey } from "./drafts"

/** Only an already authenticated, mounted chat may edit a local offline draft.
 * A remembered display name from an offline boot is not an authenticated role.
 * The scope check is repeated at the write, never only in render. */
export function useOfflineDraftMode(draftKey?: string, sessionID?: string) {
  const auth = useAuthOrNull()
  const account = useRef(auth?.user)
  const key = draftKey && draftStorageKey(draftKey)
  const stillScoped = () => !!key && !!auth?.user && account.current === auth.user &&
    auth.status === "authenticated" && !!auth.role && draftKey === sessionID &&
    scopedKey(key) === `openchat.user:${auth.user}:${key}`
  return {
    allowed: stillScoped(),
    stillScoped,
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
