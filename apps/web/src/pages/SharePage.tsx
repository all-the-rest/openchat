import { useMemo } from "react"
import { Navigate, useLocation } from "react-router-dom"
import { sharedTextFromSearch } from "../pwa/share"

/**
 * Web Share Target landing route (#86): the manifest `share_target`
 * action (`GET /share?title=…&text=…&url=…`) lands here, inside the
 * protected shell, so an unauthenticated share takes the normal login
 * round trip and returns with the query — and therefore the content —
 * intact (the `from` state carries pathname + search + hash).
 *
 * Composed, bounded draft text is forwarded to the landing page as
 * router state, which fills the composer through `fillRequest` — the
 * same never-sends path as a landing suggestion — and then scrubs the
 * state. The parameter-carrying URL is replaced, never kept in history.
 * An empty or whitespace-only share composes to `""` and simply lands
 * on the new-chat page with an empty draft.
 */
export function SharePage() {
  const { search } = useLocation()
  const draft = useMemo(() => sharedTextFromSearch(search), [search])

  if (!draft) return <Navigate to="/" replace />
  return <Navigate to="/" replace state={{ sharedDraft: draft }} />
}
