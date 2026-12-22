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
      await page.goto("/rune/settings/appearance")

      const surface = page.getByTestId("rune-surface")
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
        "language-setting-de",
        "language-current",
        "motion-setting",
        "motion-setting-reduce",
        "motion-setting-no-preference",
        "motion-hint",
        "motion-current",
        "appearance-preview",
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
    await page.goto("/rune/settings/appearance")
    await expect(page.getByTestId("rune-surface")).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("theme-setting-dark").click()
    await expect(page.locator("html")).toHaveAttribute("data-theme", "openchat")

    await page.getByTestId("motion-setting-reduce").click()
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")

    await page.getByTestId("motion-setting-no-preference").click()
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
    expect(external).toEqual([])
  })
})
