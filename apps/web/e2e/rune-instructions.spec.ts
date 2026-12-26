import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune instructions editor (#165): the island renders the
 * catalogue and the stored text React loaded, and the save round-trip stays
 * React-owned. `/settings/agents` keeps the React view.
 */
test.describe("Rune instructions editor", () => {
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
    test(`renders the instructions contract at ${width}px without overflow`, async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.setViewportSize({ width, height: 844 })
      await page.goto("/")
      await login(page)
      await page.goto("/rune/settings/instructions")

      const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-instructions"]')
      await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
      await expect(surface).toHaveAttribute("data-rune-island", "openchat-instructions")

      await expect(page.getByTestId("instructions-editor")).toBeVisible()
      // The heading and the agent chips are exposed by role, not testid.
      await expect(
        page.getByRole("heading", { name: /^Custom instructions for / }),
      ).toBeVisible()
      await expect(page.getByRole("radio").first()).toBeVisible()
      await expect(page.getByTestId("instructions-status")).toBeVisible()
      await expect(page.getByTestId("instructions-text")).toBeVisible()
      await expect(page.getByTestId("instructions-count")).toBeVisible()
      await expect(page.getByTestId("instructions-save")).toBeVisible()
      await expect(page.getByTestId("instructions-cancel")).toBeVisible()

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `at ${width}px`).toBeLessThanOrEqual(0)
      expect(external).toEqual([])
    })
  }

  test("typing enables save, cancel reverts and save round-trips", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/instructions")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-instructions"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    const field = page.getByTestId("instructions-text")
    const save = page.getByTestId("instructions-save")
    const cancel = page.getByTestId("instructions-cancel")
    await expect(field).toBeVisible()
    const original = await field.inputValue()

    // An unchanged draft cannot be saved.
    await expect(save).toHaveAttribute("aria-disabled", "true")

    await field.fill(`${original} rune edit`)
    await expect(save).not.toHaveAttribute("aria-disabled", "true")
    await cancel.click()
    // Cancel reseeds the island draft from the stored text.
    await expect(field).toHaveValue(original)

    await field.fill(`${original} rune saved`)
    await save.click()
    // The round-trip re-read the stored text and reported it saved.
    await expect(page.getByTestId("instructions-saved")).toBeVisible()
    expect(external).toEqual([])
  })
})
