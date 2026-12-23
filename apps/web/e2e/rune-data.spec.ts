import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune Data sub-view (#165): the island renders the
 * export state React loaded and reports intents back. The export round-trip
 * clicks a session's export button and waits for the Markdown download.
 * `/settings/data` stays React-owned (its delete-all section is not mirrored).
 */
test.describe("Rune data settings", () => {
  test.beforeEach(async ({ page, request }) => {
    // The wasm bundle is a gitignored build artifact: skip on a fresh
    // checkout until `apps/web-rune/build-web.sh` has run.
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
    test(`renders the data contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings/data")

      const surface = page.getByTestId("rune-surface")
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-data")

      await expect(page.getByTestId("settings-data")).toBeVisible()
      await expect(page.getByTestId("data-export-all")).toBeVisible()
      await expect(page.getByTestId("data-session-row").first()).toBeVisible()
      await expect(page.getByTestId("data-note")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("exporting a session downloads its Markdown transcript", async ({ page }) => {
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/data")
    await expect(page.getByTestId("rune-surface")).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    const download = page.waitForEvent("download", { timeout: 30_000 })
    await page.getByTestId("data-export-session").first().click()
    const file = await download
    expect(file.suggestedFilename()).toMatch(/\.md$/)
    // The export settles with the success announcement in the status region.
    await expect(page.getByTestId("data-status")).toHaveText("Export downloaded.", {
      timeout: 30_000,
    })
  })
})
