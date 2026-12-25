import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune Settings index (#165): the island renders the
 * same contract the React settings index exposes (server status rows and the
 * section navigation), asks React to navigate, and does not overflow at phone
 * or desktop widths. `/settings` itself stays React-owned in this slice.
 */
test.describe("Rune settings index", () => {
  test.beforeEach(async ({ page, request }) => {
    // The wasm bundle is a gitignored build artifact: skip on a fresh
    // checkout or in CI until the deploy pipeline builds it.
    const bundle = await request.get("/rune/app.js")
    const isBundle =
      bundle.ok() && (bundle.headers()["content-type"] ?? "").includes("javascript")
    test.skip(!isBundle, "Rune bundle not built (apps/web-rune/build-web.sh)")
    await page.addInitScript(() => {
      const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
      // Let Playwright drive mirrored controls like normal DOM elements.
      host.RUNE_AUTOMATION = true
      // Headless CI has no usable WebGPU adapter; Rune's CPU renderer is the
      // documented fallback and draws the same tree.
      host.RUNE_CPU_FIRST = "only"
    })
  })

  for (const width of [390, 1280]) {
    test(`renders the settings contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-settings"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-settings")

      // The same data-testid contract as the React index.
      for (const id of [
        "status-version",
        "status-host",
        "status-dictation",
        "status-documents",
        "settings-nav-overview",
        "settings-nav-models",
        "settings-nav-appearance",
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

  test("a nav press navigates the React shell", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-settings"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )
    await page.getByTestId("settings-nav-appearance").click()
    await expect(page).toHaveURL(/\/settings\/appearance$/)
    expect(external).toEqual([])
  })
})
