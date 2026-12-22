import { useId } from "react"
import { ChoiceGroup } from "../components/controls"
import { useI18n, useT } from "../i18n/provider"
import type { Locale } from "../i18n"
import { useMotion, type MotionSetting } from "../theme/motion"
import { useTheme, type ThemeSetting } from "../theme/provider"
import { useHeadingFocus } from "./useSettleFocus"

const HEADING = "text-sm font-semibold text-secondary"
const HINT = "mt-1 text-xs text-muted"

/**
 * Appearance sub-view (#78): theme (system/light/dark) through the theme
 * provider's persisted setting, language through the existing i18n switch,
 * and the reduced-motion setting through `MotionProvider` — `auto` follows
 * the OS `prefers-reduced-motion`, the explicit choices set
 * `data-motion` on the root, which collapses transition durations in CSS.
 *
 * Each set has at most three options, so #215 renders them as radio chips
 * instead of dropdowns. `LocaleSelect` stays a select outside this view: the
 * sidebar and login header are compact chrome, not appearance settings.
 */
export function AppearanceSettings() {
  const t = useT()
  const headingRef = useHeadingFocus()
  const { locale, setLocale } = useI18n()
  const { setting: themeSetting, theme, setSetting: setThemeSetting } = useTheme()
  const { setting: motionSetting, reduced, setMotion } = useMotion()
  const themeHeadingID = useId()
  const languageHeadingID = useId()
  const motionHeadingID = useId()
  const motionHintID = useId()

  const themeLabels: Record<ThemeSetting, string> = {
    system: t("settings.themeSystem"),
    light: t("settings.themeLight"),
    dark: t("settings.themeDark"),
  }
  const motionLabels: Record<MotionSetting, string> = {
    auto: t("settings.motionAuto"),
    reduce: t("settings.motionReduce"),
    "no-preference": t("settings.motionFull"),
  }
  const languageLabels: Record<Locale, string> = {
    en: t("language.en"),
    de: t("language.de"),
  }

  return (
    <div className="flex flex-col gap-6" data-testid="settings-appearance">
      <div>
        <h2 ref={headingRef} tabIndex={-1} className="text-xl font-semibold outline-none">
          {t("settings.navAppearance")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t("settings.appearanceDescription")}</p>
      </div>

      <section aria-labelledby={themeHeadingID}>
        <h3 id={themeHeadingID} className={HEADING}>
          {t("theme.label")}
        </h3>
        <p className={HINT}>{t("settings.themeDescription")}</p>
        <ChoiceGroup
          testId="theme-setting"
          labelledBy={themeHeadingID}
          value={themeSetting}
          options={[
            { value: "system", label: t("settings.themeSystem") },
            { value: "light", label: t("settings.themeLight") },
            { value: "dark", label: t("settings.themeDark") },
          ]}
          onChange={setThemeSetting}
          className="mt-2"
        />
        <p className={HINT} data-testid="theme-current">
          {t("settings.currentValue", { value: themeLabels[themeSetting] })}
        </p>
      </section>

      <section aria-labelledby={languageHeadingID}>
        <h3 id={languageHeadingID} className={HEADING}>
          {t("language.label")}
        </h3>
        <p className={HINT}>{t("settings.languageDescription")}</p>
        <ChoiceGroup
          testId="language-setting"
          labelledBy={languageHeadingID}
          value={locale}
          options={[
            { value: "en", label: t("language.en") },
            { value: "de", label: t("language.de") },
          ]}
          onChange={setLocale}
          className="mt-2"
        />
        <p className={HINT} data-testid="language-current">
          {t("settings.currentValue", { value: languageLabels[locale] })}
        </p>
      </section>

      <section aria-labelledby={motionHeadingID}>
        <h3 id={motionHeadingID} className={HEADING}>
          {t("settings.motionLabel")}
        </h3>
        <p className={HINT}>{t("settings.motionDescription")}</p>
        <ChoiceGroup
          testId="motion-setting"
          labelledBy={motionHeadingID}
          describedBy={motionHintID}
          value={motionSetting}
          options={[
            { value: "auto", label: t("settings.motionAuto") },
            { value: "reduce", label: t("settings.motionReduce") },
            { value: "no-preference", label: t("settings.motionFull") },
          ]}
          onChange={setMotion}
          className="mt-2"
        />
        <p id={motionHintID} className={HINT} data-testid="motion-hint">
          {reduced ? t("settings.motionReducedOn") : t("settings.motionReducedOff")}
        </p>
        <p className={HINT} data-testid="motion-current">
          {t("settings.currentValue", { value: motionLabels[motionSetting] })}
        </p>
      </section>

      <AppearancePreview theme={theme} reduced={reduced} />
    </div>
  )
}

/**
 * Cheap sample rendered with the active tokens: the theme is already on the
 * document, so the card shows the real surfaces; the bar carries a CSS
 * animation that the reduced-motion rules collapse. The data attributes make
 * both facts assertable in jsdom, where computed durations are not.
 */
function AppearancePreview({ theme, reduced }: { theme: "dark" | "light"; reduced: boolean }) {
  const t = useT()
  const headingID = useId()
  const themeLabel = theme === "dark" ? t("settings.themeDark") : t("settings.themeLight")
  return (
    <section
      aria-labelledby={headingID}
      data-testid="appearance-preview"
      data-theme={theme}
      data-motion={reduced ? "reduced" : "full"}
    >
      <h3 id={headingID} className={HEADING}>
        {t("settings.previewLabel")}
      </h3>
      <div className="mt-2 rounded-card border border-subtle bg-surface p-4">
        <p className="text-sm font-medium">{t("settings.previewTitle")}</p>
        <p className="mt-1 text-xs text-muted">{t("settings.previewBody")}</p>
        <div className="mt-3 flex items-center gap-2">
          <span className="inline-flex min-h-8 items-center rounded-bubble bg-bubble-user px-3 text-sm text-bubble-user-text">
            {t("settings.previewBubble")}
          </span>
          <span className="inline-flex min-h-8 items-center rounded-bubble border border-subtle bg-elevated px-3 text-sm text-secondary">
            {t("settings.previewReply")}
          </span>
        </div>
        <div className="mt-4 h-2 overflow-hidden rounded-full bg-hover" aria-hidden="true">
          <div
            data-testid="motion-sample"
            className="h-full w-1/3 rounded-full bg-focus-ring animate-pulse"
          />
        </div>
        <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-2 gap-y-1 text-xs">
          <dt className="text-muted">{t("settings.previewTheme")}</dt>
          <dd data-testid="preview-theme">{themeLabel}</dd>
          <dt className="text-muted">{t("settings.previewMotion")}</dt>
          <dd data-testid="preview-motion">
            {reduced ? t("settings.previewMotionReduced") : t("settings.previewMotionFull")}
          </dd>
        </dl>
      </div>
    </section>
  )
}
