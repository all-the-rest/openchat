import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { LOCALE_STORAGE_KEY } from "../src/i18n"
import { I18nProvider } from "../src/i18n/provider"
import { AppearanceSettings } from "../src/settings/AppearanceSettings"
import { MOTION_STORAGE_KEY, MotionProvider } from "../src/theme/motion"
import { THEME_STORAGE_KEY, ThemeProvider } from "../src/theme/provider"

/**
 * #215: the appearance choices are radio groups with roving tabindex. The
 * providers are mounted without overrides so a remount reads what the first
 * mount persisted, which is the reload path in miniature.
 */
function renderAppearance() {
  return render(
    <ThemeProvider>
      <MotionProvider>
        <I18nProvider>
          <AppearanceSettings />
        </I18nProvider>
      </MotionProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
  delete document.documentElement.dataset.theme
})

describe("appearance choice groups (#215)", () => {
  it("moves through the theme group with arrows, Home and End, wrapping at the ends", async () => {
    const user = userEvent.setup()
    renderAppearance()
    const group = screen.getByRole("radiogroup", { name: "Theme" })
    const [system, light, dark] = within(group).getAllByRole("radio")

    expect(system).toBeChecked()
    expect(system).toHaveAttribute("tabindex", "0")
    expect(light).toHaveAttribute("tabindex", "-1")
    expect(screen.getByTestId("theme-current")).toHaveTextContent("Current: System")

    system!.focus()
    await user.keyboard("{ArrowRight}")
    expect(light).toBeChecked()
    expect(light).toHaveFocus()
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe("light")

    await user.keyboard("{ArrowRight}")
    expect(dark).toBeChecked()
    await user.keyboard("{ArrowRight}")
    expect(system).toBeChecked()
    expect(system).toHaveFocus()
    await user.keyboard("{ArrowLeft}")
    expect(dark).toBeChecked()
    await user.keyboard("{Home}")
    expect(system).toBeChecked()
    await user.keyboard("{End}")
    expect(dark).toBeChecked()
    expect(dark).toHaveAttribute("tabindex", "0")
    expect(system).toHaveAttribute("tabindex", "-1")
    expect(screen.getByTestId("theme-current")).toHaveTextContent("Current: Dark")
  })

  it("moves through the motion group and reflects the resolved reduction", async () => {
    const user = userEvent.setup()
    renderAppearance()
    const group = screen.getByRole("radiogroup", { name: "Motion" })
    const auto = within(group).getByRole("radio", { name: "Auto (follow system)" })

    auto.focus()
    await user.keyboard("{ArrowDown}")
    expect(screen.getByTestId("motion-setting-reduce")).toBeChecked()
    expect(window.localStorage.getItem(MOTION_STORAGE_KEY)).toBe("reduce")
    expect(document.documentElement.dataset.motion).toBe("reduced")
    expect(screen.getByTestId("motion-hint")).toHaveTextContent("Reduced motion is on")

    await user.keyboard("{ArrowUp}")
    expect(auto).toBeChecked()
    expect(screen.getByTestId("motion-current")).toHaveTextContent("Current: Auto (follow system)")
  })

  it("moves through the language group and switches the locale", async () => {
    const user = userEvent.setup()
    renderAppearance()
    const group = screen.getByRole("radiogroup", { name: "Interface language" })
    const english = within(group).getByRole("radio", { name: "English" })

    english.focus()
    await user.keyboard("{ArrowRight}")
    expect(within(group).getByRole("radio", { name: "Deutsch" })).toBeChecked()
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("de")
    expect(document.documentElement.lang).toBe("de")

    await user.keyboard("{ArrowLeft}")
    expect(within(group).getByRole("radio", { name: "English" })).toBeChecked()
    expect(window.localStorage.getItem(LOCALE_STORAGE_KEY)).toBe("en")
  })

  it("keeps every choice checked after a remount", async () => {
    const user = userEvent.setup()
    const first = renderAppearance()
    await user.click(screen.getByTestId("theme-setting-light"))
    await user.click(screen.getByTestId("motion-setting-reduce"))
    await user.click(screen.getByTestId("language-setting-de"))
    first.unmount()

    renderAppearance()
    expect(screen.getByTestId("theme-setting-light")).toBeChecked()
    expect(screen.getByTestId("motion-setting-reduce")).toBeChecked()
    expect(screen.getByTestId("language-setting-de")).toBeChecked()
    expect(screen.getByTestId("appearance-preview")).toHaveAttribute("data-theme", "light")
    expect(screen.getByTestId("appearance-preview")).toHaveAttribute("data-motion", "reduced")
  })

  it("previews the resolved theme and the reduced-motion state", async () => {
    const user = userEvent.setup()
    renderAppearance()
    const preview = screen.getByTestId("appearance-preview")
    expect(preview).toHaveAttribute("data-theme", "dark")
    expect(preview).toHaveAttribute("data-motion", "full")
    expect(screen.getByTestId("preview-theme")).toHaveTextContent("Dark")
    expect(screen.getByTestId("preview-motion")).toHaveTextContent("Full: the sample pulses.")

    await user.click(screen.getByTestId("theme-setting-light"))
    expect(preview).toHaveAttribute("data-theme", "light")
    expect(screen.getByTestId("preview-theme")).toHaveTextContent("Light")

    await user.click(screen.getByTestId("motion-setting-reduce"))
    expect(preview).toHaveAttribute("data-motion", "reduced")
    expect(screen.getByTestId("preview-motion")).toHaveTextContent(
      "Reduced: the sample stays still.",
    )
    // The sample keeps its animation class; the root's data-motion rule is
    // what collapses the duration in the browser.
    expect(screen.getByTestId("motion-sample")).toHaveClass("animate-pulse")
  })
})
