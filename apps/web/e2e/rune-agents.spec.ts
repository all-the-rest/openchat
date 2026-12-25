import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, storedKey } from "./helpers"

/**
 * Parity proof for the Rune Agents sub-view (#165): the island renders the
 * catalogue React loaded and the set-default round-trip re-renders the marker.
 * The personalization editors stay React-owned, so `/settings/agents` stays
 * the React view.
 */
test.describe("Rune agents settings", () => {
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
      // A fresh browser default per test run, independent of other specs.
      // The app scopes stored keys to the signed-in account.
      localStorage.removeItem(storedKey("openchat.completion"))
    })
  })

  for (const width of [390, 1280]) {
    test(`renders the agents contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/settings/agents")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-agents"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-agents")

      await expect(page.getByTestId("settings-agents")).toBeVisible()
      await expect(page.getByTestId("agents-status")).toBeVisible()
      await expect(page.getByTestId("agent-row").first()).toBeVisible()
      await expect(page.getByTestId("agent-set-default").first()).toBeVisible()
      await expect(page.getByTestId("agents-approvals-link")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("choosing a default agent re-renders the marker and the clear action", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/settings/agents")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-agents"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("agent-set-default").first().click()
    await expect(page.getByTestId("agent-browser-default")).toBeVisible()
    await expect(page.getByTestId("agent-clear-default")).toBeVisible()

    await page.getByTestId("agent-clear-default").click()
    await expect(page.getByTestId("agent-browser-default")).toHaveCount(0)
    await expect(page.getByTestId("agent-clear-default")).toHaveCount(0)
    expect(external).toEqual([])
  })
})
