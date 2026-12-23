import { useI18n, useT } from "../i18n/provider"
import { useHeadingFocus } from "../settings/useSettleFocus"
import { RuneSurface } from "../rune/RuneSurface"
import { useMotion } from "../theme/motion"
import { useTheme } from "../theme/provider"
import type { MotionSetting } from "../theme/motion"
import type { ThemeSetting } from "../theme/provider"

const THEME_SETTINGS: readonly ThemeSetting[] = ["system", "light", "dark"]
const MOTION_SETTINGS: readonly MotionSetting[] = ["auto", "reduce", "no-preference"]

/**
 * Development parity route for the Rune Appearance sub-view (#165). The React
 * providers stay authoritative: the island receives their current values and
 * reports a choice back, which this page applies through the same setters the
 * React view uses (persistence and `data-theme`/`data-motion` stay in React).
 *
 * The host is taller than the viewport on purpose: a Rune canvas clips what
 * does not fit, so a short host would hide the lower controls. The flipped
 * surface will size the island to the real layout instead.
 */
export function RuneAppearancePage() {
  const { setting: theme, theme: resolved, setSetting: setTheme } = useTheme()
  const { setting: motion, reduced, setMotion } = useMotion()
  const { locale, setLocale } = useI18n()
  const t = useT()
  // The layout delegates focus to the arriving view: the canvas heading is
  // not a DOM node, so a hidden heading takes the focus seat.
  const headingRef = useHeadingFocus()

  return (
    <div
      data-testid="rune-appearance"
      className="flex min-h-0 flex-1 flex-col overflow-y-auto"
    >
      <h2 ref={headingRef} tabIndex={-1} className="sr-only">
        {t("settings.navAppearance")}
      </h2>
      <div className="mx-auto w-full max-w-[768px] p-4">
        <RuneSurface
          island="openchat-appearance"
          className="h-[1600px] w-full"
          props={{ theme, resolved, motion, locale, reduced }}
          onChange={(detail) => {
            const change = (detail ?? {}) as {
              theme?: unknown
              motion?: unknown
              locale?: unknown
            }
            if (typeof change.theme === "string" && THEME_SETTINGS.includes(change.theme as ThemeSetting)) {
              setTheme(change.theme as ThemeSetting)
            }
            if (
              typeof change.motion === "string" &&
              MOTION_SETTINGS.includes(change.motion as MotionSetting)
            ) {
              setMotion(change.motion as MotionSetting)
            }
            if (change.locale === "en" || change.locale === "de") setLocale(change.locale)
          }}
        />
      </div>
    </div>
  )
}
