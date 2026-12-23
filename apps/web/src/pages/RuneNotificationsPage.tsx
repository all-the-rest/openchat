import type { PushCategory } from "@openchat/contracts"
import { usePushSettings } from "../settings/usePushSettings"
import { RuneSurface } from "../rune/RuneSurface"

const CATEGORIES: readonly PushCategory[] = ["turns", "automations", "permissions"]

function isCategory(value: unknown): value is PushCategory {
  return typeof value === "string" && CATEGORIES.includes(value as PushCategory)
}

/**
 * Development parity route for the Rune Notifications sub-view (#165). The
 * push state and browser APIs stay in React (`usePushSettings`); the island
 * renders them and reports switch/retry intents back.
 *
 * The host is deliberately taller than the viewport: a Rune canvas clips what
 * does not fit, so a short host would hide the lower rows.
 */
export function RuneNotificationsPage() {
  const {
    mode,
    errorKind,
    unsupportedReason,
    preferences,
    toggleMaster,
    toggleCategory,
    retry,
  } = usePushSettings()

  return (
    <div
      data-testid="rune-notifications"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-notifications"
          className="h-[1200px] w-full"
          props={{
            mode,
            turns: preferences.turns,
            automations: preferences.automations,
            permissions: preferences.permissions,
            error: errorKind ?? "",
            unsupported: mode === "unsupported" ? unsupportedReason : "",
          }}
          onChange={(detail) => {
            const change = (detail ?? {}) as { action?: unknown; category?: unknown }
            if (change.action === "master") void toggleMaster()
            else if (change.action === "category" && isCategory(change.category)) {
              void toggleCategory(change.category)
            } else if (change.action === "retry") void retry()
          }}
        />
      </div>
    </div>
  )
}
