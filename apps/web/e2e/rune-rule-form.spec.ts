import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune rule form (#165): the island renders the fields
 * and the mode chips, and a save with an empty draft reports the field error
 * through the host. `/settings/agents` keeps the React editor.
 */
test.describe("Rune rule form", () => {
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
    test(`renders the form contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings/rule-form")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-rule-form"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-rule-form")

      await expect(page.getByTestId("rule-form")).toBeVisible()
      await expect(page.getByTestId("rule-save")).toBeVisible()
      await expect(page.getByTestId("rule-mode-auto")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("the auto mode previews and an empty save reports the field error", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/rule-form")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-rule-form"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("rule-mode-auto").click()
    await expect(page.getByTestId("rule-auto-any-resource")).toBeVisible()

    // The tool is required: the host validates the reported draft and
    // renders the field-tied error back into the island.
    await page.getByTestId("rule-save").click()
    await expect(page.getByTestId("rule-field-error")).toBeVisible()

    expect(external).toEqual([])
  })
})
