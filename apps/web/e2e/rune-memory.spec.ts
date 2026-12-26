import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune shared-memory switch (#165): the island renders
 * the state React loaded and the toggle round-trip re-renders from the BFF
 * answer. `/settings/agents` stays the React view.
 */
test.describe("Rune memory settings", () => {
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
    test(`renders the memory contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings/memory")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-memory"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-memory")

      await expect(page.getByTestId("memory-settings")).toBeVisible()
      await expect(page.getByTestId("memory-settings-status")).toBeVisible()
      await expect(page.getByTestId("memory-settings-shared")).toBeVisible()
      await expect(page.getByTestId("memory-settings-archive")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("toggling the switch round-trips through the BFF", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/memory")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-memory"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    const toggle = page.getByTestId("memory-settings-shared")
    await expect(toggle).toBeVisible()
    const before = await toggle.getAttribute("aria-checked")
    try {
      await toggle.click()
      await expect(page.getByTestId("memory-settings-status")).toHaveText(
        "Memory setting saved.",
      )
      await expect(toggle).toHaveAttribute("aria-checked", before === "true" ? "false" : "true")
    } finally {
      // The specs share one BFF and one memory directory: never leave the
      // switch flipped for the next spec.
      if ((await toggle.getAttribute("aria-checked")) !== before) {
        await toggle.click()
        await expect(toggle).toHaveAttribute("aria-checked", before ?? "true")
      }
    }
    expect(external).toEqual([])
  })
})
