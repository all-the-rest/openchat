import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune pet creation panel (#165): the island renders the
 * start action that React wired through `usePetCreation`, and a start reports
 * back - the panel when the BFF supports the session, the localized error
 * otherwise. `/settings/pets` keeps the React view.
 */
test.describe("Rune pet creation", () => {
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
    test(`renders the creation contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings/pet-creation")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-pet-creation"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-pet-creation")

      await expect(page.getByTestId("pet-creation")).toBeVisible()
      await expect(page.getByTestId("pet-creation-start")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("a start reports back as the panel or the localized error", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/pet-creation")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-pet-creation"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("pet-creation-start").click()
    // The fake backend may not support the creation session: either the
    // pending panel or the localized error proves the intent round-trip.
    await expect(
      page.getByTestId("pet-creation-pending").or(page.getByTestId("pet-creation-error")),
    ).toBeVisible({ timeout: 30_000 })
    expect(external).toEqual([])
  })
})
