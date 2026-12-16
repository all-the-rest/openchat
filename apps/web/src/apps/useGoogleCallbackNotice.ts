import { useEffect, useRef, type Dispatch, type SetStateAction } from "react"
import { useLocation, useNavigate } from "react-router-dom"
import { googleCallbackErrorKey, type AppNotice } from "./errors"

/**
 * The Google callback outcome on `/apps` (#87). The BFF callback redirects
 * here with a fixed outcome code (`?google=connected`, or `?google=error&
 * code=<fixed>`): surface it once — notice/banner keyed by the fixed code,
 * never reflected text — and strip the params so a refresh does not repeat
 * it. Split from `AppsPage` so the page stays within the length budget.
 */
export function useGoogleCallbackNotice(
  setNotice: Dispatch<SetStateAction<AppNotice | null>>,
  setBanner: Dispatch<SetStateAction<AppNotice | null>>,
): void {
  const location = useLocation()
  const navigate = useNavigate()
  const handled = useRef(false)

  useEffect(() => {
    if (handled.current) return
    const params = new URLSearchParams(location.search)
    const google = params.get("google")
    if (google === null) return
    handled.current = true
    if (google === "connected") {
      setNotice({ key: "apps.google.noticeConnected" })
    } else if (google === "error") {
      setBanner({ key: googleCallbackErrorKey(params.get("code")) })
    }
    params.delete("google")
    params.delete("code")
    const query = params.toString()
    void navigate(
      `${location.pathname}${query ? `?${query}` : ""}${location.hash}`,
      { replace: true },
    )
  }, [location.pathname, location.search, location.hash, navigate, setNotice, setBanner])
}
