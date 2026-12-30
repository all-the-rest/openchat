/**
 * Legacy deployment-mode helpers. The native bridge uses the gate reload
 * marker below, not this module's in-memory mode, to prevent reload loops.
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

export type GateReloadMode = "auto" | "manual"

/**
 * What a gate reload would do. Automatic reloads run at most once per page
 * realm: the marker survives the reload, so a dead gate cannot loop. A manual
 * click is different - the user asked, so it always reloads the current URL
 * (never `/`, which would discard an invite fragment or a share path).
 */
export function gateReloadAction(mode: GateReloadMode = "auto"): "navigate" | "reload" | "blocked" {
  if (mode === "manual") return "reload"
  try {
    if (sessionStorage.getItem(GATE_RELOAD_MARKER)) return "blocked"
    sessionStorage.setItem(GATE_RELOAD_MARKER, "1")
  } catch {
    // Storage may be blocked; the assign still runs.
  }
  return "navigate"
}

/** Returns false only when an automatic reload was suppressed by the marker. */
export function reloadForGate(mode: GateReloadMode = "auto"): boolean {
  const action = gateReloadAction(mode)
  if (action === "blocked") return false
  if (action === "reload") window.location.reload()
  else window.location.assign("/")
  return true
}

/** A successful `/me` means the gate worked; allow a reload on a later 401. */
export function clearGateReloadMarker(): void {
  try {
    sessionStorage.removeItem(GATE_RELOAD_MARKER)
  } catch {
    // Storage may be blocked; nothing else depends on the marker.
  }
}
