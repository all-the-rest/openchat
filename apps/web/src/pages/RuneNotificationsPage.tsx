import { useEffect } from "react"
import type { PushCategory } from "@openchat/contracts"
import { useT } from "../i18n/provider"
import { usePushSettings } from "../settings/usePushSettings"
import { useHeadingFocus } from "../settings/useSettleFocus"
import { RuneSurface } from "../rune/RuneSurface"
import { registerRunePushAdapter } from "../rune/bridge-host"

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
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()
  const {
    mode,
    errorKind,
    unsupportedReason,
    preferences,
    toggleMaster,
    toggleCategory,
    retry,
  } = usePushSettings()

  useEffect(
    () =>
      registerRunePushAdapter(globalThis, () => {
        if (mode !== "on" && mode !== "off") throw new Error("Push action unavailable")
        return toggleMaster()
      }),
    [mode, toggleMaster],
  )

  return (
    <div
      data-testid="rune-notifications"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("notifications.title")}
      </h2>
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
          onChange={(event) => {
            const category = event.payload.category
            if (event.action === "master") void toggleMaster()
            else if (event.action === "category" && isCategory(category)) {
              void toggleCategory(category)
            } else if (event.action === "retry") void retry()
          }}
        />
      </div>
    </div>
  )
}
