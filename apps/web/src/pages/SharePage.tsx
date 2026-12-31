import { useEffect, useMemo, useRef } from "react"
import { Navigate, useLocation, useNavigate } from "react-router-dom"
import {
  composeSharedText,
  shareErrorFromSearch,
  shareStashToken,
  sharedTextFromSearch,
} from "../pwa/share"
import { claimShareStash, ShareStashError } from "../pwa/share-stash"

/**
 * Web Share Target landing route (#86 GET, #105 POST/files): the manifest
 * `share_target` action lands here, inside the protected shell, so an
 * unauthenticated share takes the normal login round trip and returns with
 * the query - and therefore the content - intact (the `from` state carries
 * pathname + search + hash).
 *
 * Query shares compose bounded draft text and forward it to the landing page
 * as router state, which fills the composer through `fillRequest` - the same
 * never-sends path as a landing suggestion. A `stash` token (the POST leg)
 * is claimed once here and forwarded as draft text plus pending `File`
 * objects; a `shareError` (the BFF refused the share) or a failed claim is
 * forwarded as an honest error the landing page shows. The parameter-carrying
 * URL is replaced, never kept in history.
 */
export function SharePage() {
  const { search } = useLocation()
  const navigate = useNavigate()
  const stash = useRef(shareStashToken(search))
  const error = useMemo(() => shareErrorFromSearch(search), [search])
  const draft = useMemo(() => sharedTextFromSearch(search), [search])
  const claimed = useRef(false)

  useEffect(() => {
    const token = stash.current
    if (!token || claimed.current) return
    claimed.current = true
    // The token is a bearer capability: drop it from the address bar before
    // the claim settles. Raw replaceState (not a router navigation) is
    // synchronous, so no same-origin request can leak it via Referer.
    window.history.replaceState(null, "", "/share")
    void claimShareStash(token)
      .then((claim) =>
        navigate("/", {
          replace: true,
          state: {
            sharedDraft: composeSharedText(claim),
            sharedFiles: claim.files,
          },
        }),
      )
      .catch((failure: unknown) => {
        const code =
          failure instanceof ShareStashError && failure.code === "unknown" ? "expired" : "failed"
        navigate("/", { replace: true, state: { sharedError: code } })
      })
  }, [navigate])

  // The claim effect owns the redirect; rendering a Navigate here would
  // unmount the page before the claim resolves.
  if (stash.current) return null
  if (error) return <Navigate to="/" replace state={{ sharedError: error }} />
  if (!draft) return <Navigate to="/" replace />
  return <Navigate to="/" replace state={{ sharedDraft: draft }} />
}
