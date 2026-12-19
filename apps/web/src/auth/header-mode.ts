/**
 * Deployment-wide auth mode, kept outside the React context. The SSE notice
 * must react to header mode but renders under test providers that mock
 * `auth/provider` with only `useAuth`, so it reads this plain module instead of
 * adding a new hook those mocks do not export. `AuthProvider` is the sole
 * writer; every entry point resets it through `rememberMode(null)`.
 */
export type KnownAuthMode = "session" | "basic" | "header" | null

let currentMode: KnownAuthMode = null

export function setAuthMode(mode: KnownAuthMode): void {
  currentMode = mode
}

export function isHeaderMode(): boolean {
  return currentMode === "header"
}

/** One full reload per page realm: a broken gate must not spin forever. */
const GATE_RELOAD_MARKER = "openchat.headerGateReload"

export function reloadForGate(): void {
  try {
    if (sessionStorage.getItem(GATE_RELOAD_MARKER)) return
    sessionStorage.setItem(GATE_RELOAD_MARKER, "1")
  } catch {
    // Storage may be blocked; the assign still runs.
  }
  window.location.assign("/")
}

/** A successful `/me` means the gate worked; allow a reload on a later 401. */
export function clearGateReloadMarker(): void {
  try {
    sessionStorage.removeItem(GATE_RELOAD_MARKER)
  } catch {
    // Storage may be blocked; nothing else depends on the marker.
  }
}
