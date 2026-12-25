import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"
import { seedPet, uniquePetName } from "./pets-fixture"

/**
 * Parity proof for the Rune Pets sub-view (#165): the island renders the pet
 * choice that React loaded through `usePets`, exposes the radio state and
 * round-trips a row menu intent (the sheet download). Upload, creation and the
 * edit dialog stay React-owned, so `/settings/pets` stays the React view.
 */
test.describe("Rune pets settings", () => {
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
    test(`renders the pets choice contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/settings/pets")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-pets"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-pets")

      await expect(page.getByTestId("settings-pets")).toBeVisible()
      await expect(page.getByTestId("pet-preset-row")).toBeVisible()
      // The cleared preset is the default choice, so its radio is checked.
      await expect(page.getByTestId("pet-preset-radio")).toHaveAttribute("aria-checked", "true")

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("the row menu round-trips the download intent", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    // The row actions only exist for an owner pet, and the fake backend is
    // shared by parallel workers: seed one through the real BFF.
    await seedPet(page.request, uniquePetName("Rune menu"))
    await page.goto("/settings/pets")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-pets"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("pet-actions").first().click()
    await expect(page.getByTestId("pet-menu")).toBeVisible()
    const download = page.waitForEvent("download")
    await page.getByTestId("pet-menu-download").first().click()
    expect((await download).suggestedFilename()).toMatch(/\.png$/)
    // The menu closes after an action.
    await expect(page.getByTestId("pet-menu")).toHaveCount(0)
    expect(external).toEqual([])
  })
})
