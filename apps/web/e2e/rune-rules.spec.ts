import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune rules list (#165): the island renders the stored
 * rules and the inline delete confirmation round-trips through the host.
 * `/settings/agents` keeps the React view.
 */
test.describe("Rune rules list", () => {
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
    test(`renders the rules contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings/rules")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-rules"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-rules")

      await expect(page.getByTestId("rules-editor")).toBeVisible()
      await expect(page.getByTestId("rules-status")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("the inline delete confirmation opens and cancels", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    // Seed one rule through the real BFF, so the row and its confirm exist.
    const created = await page.request.post("/api/rules", {
      data: { actionPattern: { tool: "rune_probe" }, mode: "ask", note: "Rune e2e" },
    })
    expect(created.ok()).toBeTruthy()
    const rule = (await created.json()) as { id: string }
    try {
      await page.goto("/rune/settings/rules")
      await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-rules"]')).toHaveAttribute(
        "data-rune-status",
        "ready",
        { timeout: 60_000 },
      )
      await expect(page.getByTestId("rule-row").first()).toBeVisible()
      await page.getByTestId("rule-request-delete").first().click()
      await expect(page.getByTestId("rule-delete-confirm-button")).toBeVisible()
      await expect(page.getByTestId("rule-delete-cancel")).toBeVisible()
      await page.getByTestId("rule-delete-cancel").click()
      await expect(page.getByTestId("rule-delete-confirm-button")).toHaveCount(0)
    } finally {
      await page.request.delete(`/api/rules/${rule.id}`)
    }
    expect(external).toEqual([])
  })
})
