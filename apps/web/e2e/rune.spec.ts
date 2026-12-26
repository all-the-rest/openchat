import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Rune migration proof (#165): one Rune island mounts inside the React shell,
 * exposes its accessibility mirror with the existing data-testid contract,
 * and round-trips a state change back to React.
 */
test("Rune island mounts in the shell and round-trips state", async ({ page, request }) => {
  const external = guardExternalRequests(page)
  // The wasm bundle is a gitignored build artifact: skip instead of failing on
  // a fresh checkout or in CI until the deploy pipeline builds it.
  const bundle = await request.get("/rune/app.js")
  // The dev server answers missing files with the SPA fallback (200, HTML),
  // so the content type, not the status, tells a real bundle apart.
  const isBundle = bundle.ok() && (bundle.headers()["content-type"] ?? "").includes("javascript")
  test.skip(!isBundle, "Rune bundle not built (apps/web-rune/build-web.sh)")

  await page.addInitScript(() => {
    const host = globalThis as { RUNE_AUTOMATION?: boolean; RUNE_CPU_FIRST?: string }
    // Let Playwright drive mirrored controls like normal DOM elements.
    host.RUNE_AUTOMATION = true
    // Headless CI has no usable WebGPU adapter; Rune's CPU renderer is the
    // documented fallback and draws the same tree.
    host.RUNE_CPU_FIRST = "only"
  })

  await page.goto("/")
  await login(page)
  await page.goto("/rune")

  const surface = page.locator('[data-testid="rune-surface"][data-rune-island="openchat-surface"]')
  await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  // Scope to this surface: the shell mounts many Rune islands, so an
  // unscoped canvas locator is a strict-mode violation.
  await expect(surface.locator("canvas[data-rune-canvas]")).toBeVisible()

  // El::test_id("rune-enqueue") reaches the DOM accessibility mirror.
  const button = page.getByTestId("rune-enqueue")
  await expect(button).toBeVisible()
  const preview = page.getByTestId("rune-preview")
  await expect(preview).toHaveAttribute("data-queued", "0")
  await button.click()

  // The press mutates Rune state, emits a CustomEvent, React stores the new
  // value and feeds it back in as props: both the React-side attribute and the
  // Rune-rendered label must change.
  await expect(preview).toHaveAttribute("data-queued", "1")
  await expect(page.getByText("Queued messages: 1")).toBeVisible()
  expect(external).toEqual([])
})
