import { useId } from "react"
import { LocaleSelect } from "../components/controls"
import { useT } from "../i18n/provider"
import { isMotionSetting, useMotion, type MotionSetting } from "../theme/motion"
import { isThemeSetting, useTheme, type ThemeSetting } from "../theme/provider"
import { useHeadingFocus } from "./useSettleFocus"

const HEADING = "text-sm font-semibold text-secondary"
const SELECT = "select select-sm min-h-11 border border-subtle bg-surface lg:min-h-0 lg:pointer-coarse:min-h-11"

/**
 * Appearance sub-view (#78): theme (system/light/dark) through the theme
 * provider's persisted setting, language through the existing i18n switch,
 * and the reduced-motion toggle through `MotionProvider` — `auto` follows
 * the OS `prefers-reduced-motion`, the explicit choices set
 * `data-motion` on the root, which collapses transition durations in CSS.
 */
export function AppearanceSettings() {
  const t = useT()
  const headingRef = useHeadingFocus()
  const motionHintID = useId()
  const { setting: themeSetting, setSetting: setThemeSetting } = useTheme()
  const { setting: motionSetting, reduced, setMotion } = useMotion()

  return (
    <div className="flex flex-col gap-6" data-testid="settings-appearance">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("settings.navAppearance")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.appearanceDescription")}</p>
      </div>

      <section aria-label={t("theme.label")}>
        <h3 className={HEADING}>{t("theme.label")}</h3>
        <div className="mt-2">
          <select
            data-testid="theme-setting"
            aria-label={t("theme.label")}
            value={themeSetting}
            onChange={(event) => {
              const next: ThemeSetting = isThemeSetting(event.target.value)
                ? event.target.value
                : themeSetting
              setThemeSetting(next)
            }}
            className={SELECT}
          >
            <option value="system">{t("settings.themeSystem")}</option>
            <option value="light">{t("settings.themeLight")}</option>
            <option value="dark">{t("settings.themeDark")}</option>
          </select>
        </div>
      </section>

      <section aria-label={t("language.label")}>
        <h3 className={HEADING}>{t("language.label")}</h3>
        <div className="mt-2">
          <LocaleSelect className="min-h-11 lg:min-h-0 lg:pointer-coarse:min-h-11" />
        </div>
      </section>

      <section aria-label={t("settings.motionLabel")}>
        <h3 className={HEADING}>{t("settings.motionLabel")}</h3>
        <div className="mt-2">
          <select
            data-testid="motion-setting"
            aria-label={t("settings.motionLabel")}
            aria-describedby={motionHintID}
            value={motionSetting}
            onChange={(event) => {
              const next: MotionSetting = isMotionSetting(event.target.value)
                ? event.target.value
                : motionSetting
              setMotion(next)
            }}
            className={SELECT}
          >
            <option value="auto">{t("settings.motionAuto")}</option>
            <option value="reduce">{t("settings.motionReduce")}</option>
            <option value="no-preference">{t("settings.motionFull")}</option>
          </select>
        </div>
        <p id={motionHintID} className="mt-1 text-xs text-muted" data-testid="motion-hint">
          {reduced ? t("settings.motionReducedOn") : t("settings.motionReducedOff")}
        </p>
      </section>
    </div>
  )
}
