import { msg } from "@lingui/core/macro"

export const connectors = {
  "settings.connectorsGoogleChecking": msg({
    id: "settings.connectorsGoogleChecking",
    message: "Checking Google status…",
  }),
  "settings.connectorsGoogleStatusFailed": msg({
    id: "settings.connectorsGoogleStatusFailed",
    message: "Google status could not be loaded. Retry is available.",
  }),
  "settings.connectorsGoogleStatusConnected": msg({
    id: "settings.connectorsGoogleStatusConnected",
    message: "Google status: Connected.",
  }),
  "settings.connectorsGoogleStatusDisconnected": msg({
    id: "settings.connectorsGoogleStatusDisconnected",
    message: "Google status: Not connected.",
  }),
  "settings.connectorsGoogleStatusNeedsAuth": msg({
    id: "settings.connectorsGoogleStatusNeedsAuth",
    message: "Google status: Sign-in is needed.",
  }),
  "settings.connectorsGoogleStatusNotConfigured": msg({
    id: "settings.connectorsGoogleStatusNotConfigured",
    message: "Google status: Not configured.",
  }),
  "settings.connectorsGoogleRetry": msg({
    id: "settings.connectorsGoogleRetry",
    message: "Retry Google status",
  }),
  "settings.connectorsGoogleRefresh": msg({
    id: "settings.connectorsGoogleRefresh",
    message: "Refresh Google status",
  }),
  "settings.connectorsGoogleStatusForbidden": msg({
    id: "settings.connectorsGoogleStatusForbidden",
    message: "Google status is available only to administrators.",
  }),
  "settings.connectorsGoogleStatusUnsupported": msg({
    id: "settings.connectorsGoogleStatusUnsupported",
    message: "This host does not support Google status.",
  }),
} as const
