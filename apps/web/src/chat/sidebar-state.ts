import { scopedStorage } from "../storage/scope"

/** Per-browser desktop collapse of the sidebar (#207). */
export const SIDEBAR_COLLAPSED_STORAGE_KEY = "openchat.sidebar.collapsed"

export function readSidebarCollapsed(): boolean {
  if (typeof window === "undefined") return false
  try {
    return scopedStorage.getItem(SIDEBAR_COLLAPSED_STORAGE_KEY) === "1"
  } catch {
    return false
  }
}

/** Best effort: private browsing may refuse storage without failing the UI. */
export function writeSidebarCollapsed(collapsed: boolean): void {
  try {
    scopedStorage.setItem(SIDEBAR_COLLAPSED_STORAGE_KEY, collapsed ? "1" : "0")
  } catch {
    // The in-memory collapse still applies to this tab.
  }
}
