import { useCallback, useEffect, useRef, useState } from "react"
import type { GoogleConnectState } from "@openchat/contracts"
import { api } from "../api/client"
import { isForbidden, isUnsupported } from "../apps/errors"
import { LatestRequestGuard } from "../requests/LatestRequestGuard"

const announcements = {
  loading: "settings.connectorsGoogleChecking",
  error: "settings.connectorsGoogleStatusFailed",
  forbidden: "settings.connectorsGoogleStatusForbidden",
  unsupported: "settings.connectorsGoogleStatusUnsupported",
  connected: "settings.connectorsGoogleStatusConnected",
  disconnected: "settings.connectorsGoogleStatusDisconnected",
  needs_auth: "settings.connectorsGoogleStatusNeedsAuth",
  not_configured: "settings.connectorsGoogleStatusNotConfigured",
} as const

type Status = "loading" | "ready" | "error" | "forbidden" | "unsupported"

/** Both hosts retain the last known sign-in state independently of request failures. */
export function useConnectorGoogleStatus() {
  const [guard] = useState(() => new LatestRequestGuard())
  const inFlight = useRef(false)
  const [googleState, setState] = useState<GoogleConnectState | null>(null)
  const [googleStatus, setStatus] = useState<Status>("loading")
  const [googleAction, setAction] = useState<"retry" | "refresh" | null>(null)

  const loadGoogle = useCallback(async () => {
    const id = guard.begin()
    inFlight.current = true
    setStatus("loading")
    try {
      const value = await api.googleStatus()
      if (!guard.isCurrent(id)) return
      setState(value.state)
      setStatus("ready")
      // Keep the focused control mounted, with its old label until settlement.
      setAction((previous) => (previous === null ? null : "refresh"))
    } catch (error) {
      if (!guard.isCurrent(id)) return
      const failure = isForbidden(error)
        ? "forbidden"
        : isUnsupported(error)
          ? "unsupported"
          : "error"
      setStatus(failure)
      setAction(failure === "error" ? "retry" : null)
    } finally {
      if (guard.isCurrent(id)) inFlight.current = false
    }
  }, [guard])

  useEffect(() => {
    guard.mount()
    void loadGoogle()
    return () => guard.unmount()
  }, [guard, loadGoogle])

  const terminal = googleStatus === "forbidden" || googleStatus === "unsupported"
  return {
    googleState,
    googleStatus,
    googleAction,
    googleAnnouncement:
      announcements[googleStatus === "ready" ? googleState ?? "loading" : googleStatus],
    // Apps Retry may supersede a slow initial read, but not a terminal result.
    loadGoogle: () => {
      if (!terminal) void loadGoogle()
    },
    retryGoogle: () => { if (googleAction && !inFlight.current) void loadGoogle() },
  }
}
