import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

/**
 * Parity proof for the Rune Connectors sub-view (#165): the island renders the
 * React view's testid contract from props React loaded, and the `/apps` link
 * navigates through the shell. Production `/settings/connectors` stays
 * React-owned; this island is available only through the `/rune` proof route.
 */
test.describe("Rune connectors settings", () => {
  test.beforeEach(async ({ page, request }) => {
    // The wasm bundle is a gitignored build artifact: skip on a fresh
    // checkout or in CI until the deploy pipeline builds it.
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

  for (const { outerWidth, canvasWidth } of [
    { outerWidth: 390, canvasWidth: 358 },
    { outerWidth: 1280, canvasWidth: 736 },
  ]) {
    test(
      `renders the connectors contract at ${outerWidth}px outer / ${canvasWidth}pt canvas without overflow`,
      async ({ page }) => {
        const external = guardExternalRequests(page)
        await page.setViewportSize({ width: outerWidth, height: 844 })
        await page.goto("/")
        await login(page)
        await page.goto("/rune/settings/connectors")

        const surface = page.locator(
          '[data-testid="rune-surface"][data-rune-island="openchat-connectors"]',
        )
        await expect(surface).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
        await expect(surface).toHaveAttribute("data-rune-island", "openchat-connectors")

        for (const id of ["settings-connectors", "connectors-open-apps"]) {
          await expect(page.getByTestId(id)).toBeVisible()
        }

        const measuredCanvasWidth = await surface.evaluate((element) =>
          element.getBoundingClientRect().width,
        )
        expect(
          measuredCanvasWidth,
          `${outerWidth}px outer viewport should leave a ${canvasWidth}pt canvas`,
        ).toBe(canvasWidth)

        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth - window.innerWidth,
        )
        expect(overflow, `at ${outerWidth}px`).toBeLessThanOrEqual(0)
        expect(external).toEqual([])
      },
    )
  }

  test("server rows render and retry reloads after an error", async ({ page }) => {
    const external = guardExternalRequests(page)
    // Fail until the retry is clicked; the dev StrictMode mounts twice.
    let fail = true
    await page.route("**/api/apps", async (route) => {
      if (fail) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "apps_unavailable" }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          available: true,
          servers: [{ name: "github", title: "GitHub", status: "connected" }],
          skills: [],
        }),
      })
    })
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/connectors")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-connectors"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await expect(page.getByTestId("connectors-retry")).toBeVisible()
    fail = false
    await page.getByTestId("connectors-retry").click()

    await expect(page.getByTestId("connector-row")).toContainText("GitHub")
    await expect(page.getByTestId("connectors-open-apps")).toBeVisible()
    expect(external).toEqual([])
  })

  test("Google sidecar note survives a best-effort status fetch failure", async ({ page }) => {
    const external = guardExternalRequests(page)
    let appsAvailable = false
    let failGoogle = false
    await page.route("**/api/apps", async (route) => {
      if (!appsAvailable) {
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: "apps_unavailable" }),
        })
        return
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          available: true,
          servers: [{ name: "gmail-mcp", title: "Gmail", status: "connected" }],
          skills: [],
        }),
      })
    })
    await page.route("**/api/auth/google/status", async (route) => {
      if (!failGoogle) {
        await route.fulfill({
          status: 200,
          contentType: "application/json",
          body: JSON.stringify({ state: "disconnected" }),
        })
        return
      }
      await route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "google_unavailable" }),
      })
    })
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/connectors")

    await expect(page.getByTestId("connectors-retry")).toBeVisible()
    const announcement = page.getByTestId("rune-connectors-google-announcement")
    await expect(announcement).toHaveText("Google status: Not connected.")
    failGoogle = true
    const googleRetryRequest = page.waitForRequest((request) => {
      const url = new URL(request.url())
      return request.method() === "GET" && url.pathname === "/api/auth/google/status"
    })
    appsAvailable = true
    await page.getByTestId("connectors-retry").click()

    await googleRetryRequest
    await expect(announcement).toContainText("Google status could not be loaded.")
    await expect(page.getByTestId("connector-row")).toContainText("Needs auth")
    await expect(page.getByTestId("connector-google-note")).toContainText("No Google sign-in yet")
    expect(external).toEqual([])
  })

  test("unknown Google status never borrows a connected transport badge", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.route("**/api/apps", (route) =>
      route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          available: true,
          servers: [{ name: "gmail-mcp", title: "Gmail", status: "connected" }],
          skills: [],
        }),
      }),
    )
    await page.route("**/api/auth/google/status", (route) =>
      route.fulfill({
        status: 503,
        contentType: "application/json",
        body: JSON.stringify({ error: "google_unavailable" }),
      }),
    )
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/connectors")

    await expect(
      page.locator(
        '[data-testid="rune-surface"][data-rune-island="openchat-connectors"]',
      ),
    ).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
    const row = page.getByTestId("connector-row")
    await expect(row).toContainText("Unknown status")
    await expect(row).not.toContainText("Connected")
    expect(external).toEqual([])
  })

  test("the apps link navigates through the shell", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/rune/settings/connectors")
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-connectors"]')).toHaveAttribute(
      "data-rune-status",
      "ready",
      { timeout: 60_000 },
    )

    await page.getByTestId("connectors-open-apps").click()
    await expect(page).toHaveURL(/\/apps$/)
    expect(external).toEqual([])
  })
})
