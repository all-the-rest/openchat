import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune Accounts sub-view (#165): the island renders the
 * account list React loaded through `useAccountsSettings`. The signed-in owner
 * is the only account and cannot administer itself, so the mutation round-trip
 * is covered by the island's Rust tests. The invite card stays React-owned, so
 * `/settings/accounts` stays the React view.
 */
test.describe("Rune accounts settings", () => {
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
    test(`renders the accounts contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/settings/accounts")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-accounts"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-accounts")

      await expect(page.getByTestId("accounts-settings")).toBeVisible()
      // The owner is a super-admin on the fake BFF, so the list renders.
      await expect(page.getByTestId("accounts-list")).toBeVisible()
      await expect(page.getByTestId("account-row-owner@localhost")).toBeVisible()
      await expect(page.getByTestId("account-status-owner@localhost")).toHaveText("Active")

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }
})
