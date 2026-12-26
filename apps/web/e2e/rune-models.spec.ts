import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

const MODEL = {
  id: "test-model",
  name: "Test Model",
  providerID: "test-provider",
  providerName: "Test Provider",
  variants: [],
  contextLimit: 128000,
  capabilities: { tools: true, reasoning: false, image: false },
  status: "active",
  default: true,
}

/**
 * Parity proof for the Rune Models sub-view (#165): the island renders the
 * catalogue React loaded and reports the default choice back. The route is the
 * real `/settings/models` seat inside the production layout.
 */
test.describe("Rune models settings", () => {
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
    await page.route("**/api/models", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ models: [MODEL] }),
      }),
    )
    await page.route("**/api/models/default", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ model: MODEL }),
      }),
    )
  })

  for (const width of [390, 1280]) {
    test(`renders the models contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/settings/models")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-models"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-models")

      await expect(page.getByTestId("settings-models")).toBeVisible()
      await expect(page.getByTestId("host-default-model")).toContainText("Test Model")
      await expect(page.getByTestId("model-row")).toContainText("Test Model")
      await expect(page.getByTestId("model-context")).toBeVisible()
      await expect(page.getByTestId("model-set-default")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("choosing a default reaches the completion provider", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/settings/models")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-models"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("model-set-default").click()
    // The island re-renders from the provider's new state: the row is the
    // browser default now, and the clear action appears.
    await expect(page.getByTestId("model-browser-default")).toBeVisible()
    await expect(page.getByTestId("model-clear-default")).toBeVisible()
    expect(external).toEqual([])
  })
})
