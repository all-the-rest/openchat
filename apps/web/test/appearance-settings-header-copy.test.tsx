import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  APPEARANCE_SETTINGS_HEADER_COPY_MAX_SEAT,
  APPEARANCE_SETTINGS_HEADER_COPY_MIN_SEAT,
  AppearanceSettings,
  appearanceSettingsHeaderCopySeat,
} from "../src/settings/AppearanceSettings"
import { LOCALE_STORAGE_KEY } from "../src/i18n"
import { MOTION_STORAGE_KEY, MotionProvider } from "../src/theme/motion"
import { THEME_STORAGE_KEY, ThemeProvider } from "../src/theme/provider"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen[harness.seen.length - 1]
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const EN = {
  heading: "Appearance",
  description: "Theme, language and motion for this browser.",
  seat: 94,
}
const DE = {
  heading: "Aussehen",
  description: "Design, Sprache und Bewegung für diesen Browser.",
  seat: 94,
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderAppearance(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <ThemeProvider initialTheme="dark">
      <MotionProvider>
        <I18nProvider initialLocale={locale}>
          {withSwitch ? <LocaleSwitch /> : null}
          <AppearanceSettings />
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-appearance-settings-header-copy")
}

function copyOverlay() {
  const heading = screen.getByRole("heading", { name: EN.heading, level: 2 })
  return heading.parentElement!.querySelector('[aria-hidden="true"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
  delete document.documentElement.dataset.theme
})

describe("appearance settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 14 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(10)
    expect([...EN.description].length).toBe(44)
    expect([...DE.heading].length).toBe(8)
    expect([...DE.description].length).toBe(48)
    expect(appearanceSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(appearanceSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(APPEARANCE_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(appearanceSettingsHeaderCopySeat("x", "y")).toBe(54)
    expect(appearanceSettingsHeaderCopySeat("", "")).toBe(54)
    expect(appearanceSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(234)
    expect(appearanceSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(appearanceSettingsHeaderCopySeat("x".repeat(14 * 7), "y")).toBe(234)
    expect(appearanceSettingsHeaderCopySeat("x".repeat(14 * 8), "y")).toBeNull()
    expect(APPEARANCE_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the frame, choice groups, live values and preview outside the overlay", async () => {
    const user = userEvent.setup()
    renderAppearance("en")

    const frame = screen.getByTestId("settings-appearance")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(heading).toHaveFocus()
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    // Only the h2 + p copy block sits inside the seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--appearance-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--appearance-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--appearance-settings-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-appearance-settings-header-copy"]'))
      .toHaveClass("h-[var(--appearance-settings-header-copy-seat)]", "w-full")

    const themeGroup = screen.getByRole("radiogroup", { name: "Theme" })
    const languageGroup = screen.getByRole("radiogroup", { name: "Interface language" })
    const motionGroup = screen.getByRole("radiogroup", { name: "Motion" })
    const sections = Array.from(frame.querySelectorAll("section"))
    expect(sections).toHaveLength(4)
    for (const section of sections) {
      expect(section.getAttribute("aria-labelledby")).toBeTruthy()
      expect(copyBox.contains(section)).toBe(false)
      expect(overlay!.contains(section)).toBe(false)
    }
    const hostNodes = [
      themeGroup, languageGroup, motionGroup,
      screen.getByTestId("theme-current"),
      screen.getByTestId("language-current"),
      screen.getByTestId("motion-hint"),
      screen.getByTestId("motion-current"),
      screen.getByTestId("appearance-preview"),
      screen.getByTestId("preview-theme"),
      screen.getByTestId("preview-motion"),
      screen.getByTestId("motion-sample"),
    ]
    for (const element of hostNodes) {
      expect(copyBox.contains(element)).toBe(false)
      expect(overlay!.contains(element)).toBe(false)
    }
    expect(motionGroup.getAttribute("aria-describedby")).toBe(
      screen.getByTestId("motion-hint").id,
    )

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-appearance-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
    expect(Object.keys(copyIsland()[0]!.props)).toEqual(["headingText", "descriptionText", "seat"])

    // Programmatic heading focus, radio chips and live values stay host-owned.
    await user.click(screen.getByTestId("theme-setting-light"))
    expect(screen.getByTestId("theme-current")).toHaveTextContent("Current: Light")
    expect(screen.getByTestId("appearance-preview")).toHaveAttribute("data-theme", "light")
    await user.click(screen.getByTestId("motion-setting-reduce"))
    expect(screen.getByTestId("motion-hint")).toHaveTextContent("Reduced motion is on")
    expect(screen.getByTestId("appearance-preview")).toHaveAttribute("data-motion", "reduced")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
  })

  it("passes German props with the exact 94 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderAppearance("en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--appearance-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-appearance-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
    // The three aria-labelledby sections and their chips remain outside the overlay.
    const overlay = screen.getByRole("heading", { name: DE.heading, level: 2 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    expect(overlay.contains(screen.getByTestId("theme-setting"))).toBe(false)
    expect(screen.getAllByRole("radiogroup")).toHaveLength(3)
  })

  it("keeps every radio-chip keyboard and focus flow outside the overlay", async () => {
    const user = userEvent.setup()
    renderAppearance("en")
    const overlay = copyOverlay()
    const themeGroup = screen.getByRole("radiogroup", { name: "Theme" })
    const [system, light, dark] = within(themeGroup).getAllByRole("radio")

    // ThemeProvider starts on "dark" here (initialTheme="dark"), so ArrowRight
    // wraps to "system" and ArrowLeft moves to "light".
    expect(dark).toBeChecked()
    dark!.focus()
    await user.keyboard("{ArrowRight}")
    expect(system).toBeChecked()
    expect(system).toHaveFocus()
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("system")
    await user.keyboard("{ArrowLeft}")
    expect(dark).toBeChecked()
    await user.keyboard("{Home}")
    expect(system).toBeChecked()
    expect(system).toHaveFocus()
    await user.keyboard("{End}")
    expect(dark).toBeChecked()
    expect(dark).toHaveFocus()
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("dark")

    const motionGroup = screen.getByRole("radiogroup", { name: "Motion" })
    const auto = within(motionGroup).getByRole("radio", { name: "Auto (follow system)" })
    auto.focus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("motion-setting-reduce")).toBeChecked()
    expect(window.localStorage.getItem(MOTION_STORAGE_KEY)).toBe("reduce")
    expect(document.documentElement.dataset.motion).toBe("reduced")
    expect(screen.getByTestId("motion-hint")).toHaveTextContent("Reduced motion is on")

    const languageGroup = screen.getByRole("radiogroup", { name: "Interface language" })
    const english = within(languageGroup).getByRole("radio", { name: "English" })
    english.focus()
    await user.keyboard("{ArrowRight}")
    expect(within(languageGroup).getByRole("radio", { name: "Deutsch" })).toBeChecked()
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("de")
    expect(within(languageGroup).getByRole("radio", { name: "Deutsch" })).toHaveFocus()
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: DE.heading, descriptionText: DE.description, seat: DE.seat,
    })
    const deOverlay = screen.getByRole("heading", { name: DE.heading, level: 2 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    expect(deOverlay).toBe(overlay)
    expect(deOverlay.contains(screen.getByTestId("motion-setting-reduce"))).toBe(false)
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "settings.appearanceDescription": oversized } })
    try {
      expect(appearanceSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderAppearance("en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 }).parentElement!
        .style.getPropertyValue("--appearance-settings-header-copy-seat")).toBe("0px")
      expect(screen.getByTestId("theme-setting")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.appearanceDescription": EN.description } })
    }
  })
})
