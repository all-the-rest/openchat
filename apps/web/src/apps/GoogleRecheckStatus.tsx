import type { GoogleConnectState } from "@openchat/contracts"
import { useT } from "../i18n/provider"

export type GoogleRecheckOutcome = GoogleConnectState | "error" | "unavailable"

const RECHECK_MESSAGE = {
  connected: "apps.google.recheckConnected",
  disconnected: "apps.google.recheckDisconnected",
  needs_auth: "apps.google.recheckNeedsAuth",
  not_configured: "apps.google.recheckNotConfigured",
  error: "apps.google.recheckFailed",
  unavailable: "apps.google.recheckUnavailable",
} as const

export function GoogleRecheckStatus({
  busy,
  outcome,
}: {
  busy: boolean
  outcome: GoogleRecheckOutcome | null
}) {
  const t = useT()
  const message =
    busy ? t("apps.google.loading") : outcome === null ? null : t(RECHECK_MESSAGE[outcome])

  return (
    <p
      role="status"
      aria-live="polite"
      data-testid="apps-google-recheck-status"
      className="text-sm text-muted"
    >
      {message ?? ""}
    </p>
  )
}
