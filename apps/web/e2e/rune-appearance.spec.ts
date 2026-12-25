import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune Appearance sub-view (#165): the island renders the
 * React view's testid contract and reports choices back to the providers, so
 * `data-theme` and `data-motion` on `<html>` change exactly as with the React
 * view. `/settings/appearance` stays React-owned in this slice.
 */
test.describe("Rune appearance settings", () => {
  test.beforeEach(async ({ page, request }) => {
    // The wasm bundle is a gitignored build artifact: skip on a fresh
    // checkout or in CI until the deploy pipeline builds it.
    const bundle = await request.get("/rune/app.js")
    const isBundle =
      bundle.ok() && (bundle.headers()["content-type"] ?? "").includes("javascript")
    test.skip(!isBundle, "Rune bundle not built (apps/web-rune/build-web.sh)")
    await page.addInitScript(() => {
      const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
      host.RUNE_AUTOMATION = true
      host.RUNE_CPU_FIRST = "only"
    })
  })

  for (const width of [390, 1280]) {
    test(`renders the appearance contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/settings/appearance")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-appearance"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-appearance")

      for (const id of [
        "settings-appearance",
        "theme-setting",
        "theme-setting-system",
        "theme-setting-light",
        "theme-setting-dark",
        "theme-current",
        "language-setting",
        "language-setting-en",
        "language-setting-de",
        "language-current",
        "motion-setting",
        "motion-setting-auto",
        "motion-setting-reduce",
        "motion-setting-no-preference",
        "motion-hint",
        "motion-current",
        "appearance-preview",
        "motion-sample",
        "preview-theme",
        "preview-motion",
      ]) {
        await expect(page.getByTestId(id)).toBeVisible()
      }

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("choices flow back to the React providers", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/settings/appearance")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-appearance"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    // Pin the pre-state and click the other theme, so the assertion cannot
    // pass vacuously whatever the OS preference is.
    const initialTheme = await page.locator("html").getAttribute("data-theme")
    expect(["openchat", "openchat-light"]).toContain(initialTheme)
    const switchTo = initialTheme === "openchat" ? "light" : "dark"
    const expectedTheme = switchTo === "dark" ? "openchat" : "openchat-light"
    await page.getByTestId(`theme-setting-${switchTo}`).click()
    await expect(page.locator("html")).toHaveAttribute("data-theme", expectedTheme)
    await expect(page.getByTestId("preview-theme")).toContainText(
      switchTo === "dark" ? "Dark" : "Light",
    )

    await page.getByTestId("motion-setting-reduce").click()
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")

    await page.getByTestId("motion-setting-no-preference").click()
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full")

    await page.getByTestId("language-setting-de").click()
    await expect(page.locator("html")).toHaveAttribute("lang", "de")
    expect(external).toEqual([])
  })
})
