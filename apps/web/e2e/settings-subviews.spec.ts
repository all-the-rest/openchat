import { expect, test, type Page } from "./native-fixture"
import { guardExternalRequests, login, submitLogin } from "./helpers"

/**
 * Native settings sub-views (#78, MV-01, #165) against the fake backend:
 * deep-link return after login, no horizontal overflow at phone and desktop
 * widths, reduced-motion persistence, browser-local defaults, personalization
 * at its Agents seat, and the real CRUD/download round-trips that used to be
 * proved only through React-hosted Rune islands.
 */
const SUBVIEWS = [
  { path: "/settings", testid: "settings-index" },
  { path: "/settings/models", testid: "settings-models" },
  { path: "/settings/agents", testid: "settings-agents" },
  { path: "/settings/appearance", testid: "settings-appearance" },
  { path: "/settings/data", testid: "settings-data" },
  { path: "/settings/connectors", testid: "settings-connectors" },
  { path: "/settings/notifications", testid: "notifications-settings" },
  { path: "/settings/pets", testid: "settings-pets" },
  { path: "/settings/accounts", testid: "accounts-settings" },
] as const

/** Compact JSON fulfillment for BFF route stubs. */
function json(data: unknown, status = 200) {
  return { status, contentType: "application/json", body: JSON.stringify(data) }
}

function probeTransitionDuration(page: Page) {
  return page.evaluate(() => {
    const element = document.createElement("div")
    element.className = "transition-[width] duration-100"
    document.body.appendChild(element)
    const duration = getComputedStyle(element).transitionDuration
    element.remove()
    return duration
  })
}
test("an unauthenticated deep link to /settings/models returns there after login", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/settings/models")
  await expect(page).toHaveURL(/\/login$/)
  // The login concurrency gate answers 429 under parallel workers; the
  // helper retries exactly that (a raw click would leave the page on /login).
  await submitLogin(page)
  await expect(page).toHaveURL(/\/settings\/models$/)
  await expect(page.getByTestId("settings-models")).toBeVisible()
  expect(external).toEqual([])
})

test("the native settings index loads server status and navigates", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto("/")
  await login(page)
  await page.goto("/settings")

  await expect(page.getByTestId("settings-index")).toBeVisible()
  await expect(page.getByTestId("server-status")).toBeVisible()
  for (const id of [
    "status-version",
    "status-host",
    "status-dictation",
    "status-documents",
  ]) {
    await expect(page.getByTestId(id)).toBeVisible()
  }
  for (const name of ["Overview", "Models", "Agents", "Appearance", "Data", "Connectors"]) {
    await expect(page.getByTestId("settings-nav-link").filter({ hasText: name })).toBeVisible()
  }

  await page.getByRole("link", { name: "Appearance", exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(page.getByTestId("settings-appearance")).toBeVisible()
  expect(external).toEqual([])
})

test("the narrow settings drawer navigates and closes", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await login(page)
  await page.goto("/settings/models")
  await expect(page.getByTestId("settings-models")).toBeVisible()

  await page.getByTestId("settings-index-trigger").click()
  await expect(page.getByTestId("settings-drawer-nav")).toBeVisible()
  await page.getByRole("link", { name: "Appearance", exact: true }).click()
  await expect(page).toHaveURL(/\/settings\/appearance$/)
  await expect(page.getByTestId("settings-drawer-nav")).toHaveCount(0)
  await expect(page.getByTestId("settings-appearance")).toBeVisible()
  expect(external).toEqual([])
})

for (const width of [390, 1280]) {
  test(`settings sub-views fit ${width}px with no horizontal overflow`, async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.setViewportSize({ width, height: 844 })
    await page.goto("/")
    await login(page)
    for (const subview of SUBVIEWS) {
      await page.goto(subview.path)
      await expect(page.getByTestId(subview.testid)).toBeVisible()
      if (subview.path === "/settings/connectors") {
        await expect(page.getByTestId("connector-row").first()).toBeVisible()
      }
      await expect(page.locator("#root")).toHaveAttribute("data-rune-boot", "mounted")
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `${subview.path} at ${width}px`).toBeLessThanOrEqual(0)
    }
    expect(external).toEqual([])
  })
}

test("Connectors shows admin-only Google status without Retry", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.route("**/api/apps", (route) =>
    route.fulfill(json({
      available: true,
      servers: [{ name: "openchat-gmail", title: "Gmail", status: "connected" }],
      skills: [],
    })),
  )
  await page.route("**/api/auth/google/status", (route) =>
    route.fulfill(json({ error: { code: "forbidden" } }, 403)),
  )
  await page.goto("/settings/connectors")
  await expect(page.getByTestId("connectors-google-announcement")).toHaveText(
    "Google status is available only to administrators.",
  )
  await expect(page.getByTestId("connector-row")).toContainText("Unknown status")
  await expect(page.getByTestId("connectors-google-retry")).toHaveCount(0)
  expect(external).toEqual([])
})

test("Connectors server rows render and retry reloads after an error", async ({ page }) => {
  const external = guardExternalRequests(page)
  let fail = true
  await page.route("**/api/apps", (route) =>
    route.fulfill(fail
      ? json({ error: "apps_unavailable" }, 500)
      : json({
        available: true,
        servers: [{ name: "github", title: "GitHub", status: "connected" }],
        skills: [],
      })),
  )
  await page.goto("/")
  await login(page)
  await page.goto("/settings/connectors")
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
  await page.route("**/api/apps", (route) =>
    route.fulfill(appsAvailable
      ? json({
        available: true,
        servers: [{ name: "gmail-mcp", title: "Gmail", status: "connected" }],
        skills: [],
      })
      : json({ error: "apps_unavailable" }, 500)),
  )
  await page.route("**/api/auth/google/status", (route) =>
    route.fulfill(failGoogle
      ? json({ error: "google_unavailable" }, 503)
      : json({ state: "disconnected" })),
  )
  await page.goto("/")
  await login(page)
  await page.goto("/settings/connectors")

  await expect(page.getByTestId("connectors-retry")).toBeVisible()
  const announcement = page.getByTestId("connectors-google-announcement")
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
    route.fulfill(json({
      available: true,
      servers: [{ name: "gmail-mcp", title: "Gmail", status: "connected" }],
      skills: [],
    })),
  )
  await page.route("**/api/auth/google/status", (route) =>
    route.fulfill(json({ error: "google_unavailable" }, 503)),
  )
  await page.goto("/")
  await login(page)
  await page.goto("/settings/connectors")

  const row = page.getByTestId("connector-row")
  await expect(row).toContainText("Unknown status")
  await expect(row).not.toContainText("Connected")
  expect(external).toEqual([])
})

test("the connectors apps link navigates to /apps", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/connectors")
  await expect(page.getByTestId("connectors-open-apps")).toBeVisible()
  await page.getByTestId("connectors-open-apps").click()
  await expect(page).toHaveURL(/\/apps$/)
  expect(external).toEqual([])
})

test("appearance choices persist to document attributes and the preview", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/appearance")
  await expect(page.getByTestId("settings-appearance")).toBeVisible()

  // Pin the pre-state so the assertion cannot pass vacuously under any OS theme.
  const initialTheme = await page.locator("html").getAttribute("data-theme")
  expect(["openchat", "openchat-light"]).toContain(initialTheme)
  const switchTo = initialTheme === "openchat" ? "light" : "dark"
  const expectedTheme = switchTo === "dark" ? "openchat" : "openchat-light"
  await page.getByRole("radio", { name: switchTo === "dark" ? "Dark" : "Light" }).press("Space")
  await expect(page.getByTestId("theme-current")).toContainText(
    switchTo === "dark" ? "Dark" : "Light",
  )
  await expect(page.getByTestId("preview-theme")).toContainText(
    switchTo === "dark" ? "Dark" : "Light",
  )

  await page.getByRole("radio", { name: "Reduced motion" }).press("Space")
  await expect(page.getByTestId("motion-current")).toContainText("Reduced motion")
  await expect(page.getByTestId("preview-motion")).toContainText("Reduced")

  await page.getByRole("radio", { name: "Full motion" }).press("Space")
  await expect(page.getByTestId("motion-current")).toContainText("Full motion")
  await expect(page.getByTestId("preview-motion")).toContainText("Full")

  await page.getByRole("radio", { name: "Deutsch" }).press("Space")
  await expect(page.locator("html")).toHaveAttribute("lang", "de")
  await expect(page.getByTestId("language-current")).toContainText("Deutsch")
  await page.getByRole("radio", { name: "English" }).press("Space")
  await expect(page.locator("html")).toHaveAttribute("lang", "en")

  // Native boot reads the stored scalars into <html> on the next document load.
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-theme", expectedTheme)
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
  expect(external).toEqual([])
})

test("the reduced-motion toggle collapses computed transition durations", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/appearance")
  await expect(page.getByTestId("settings-appearance")).toBeVisible()

  // Default (`auto`, no OS preference in this harness): full-length motion.
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
  expect(parseFloat(await probeTransitionDuration(page))).toBeGreaterThanOrEqual(0.1)

  // The native document attribute is applied from stored prefs at boot.
  await page.getByRole("radio", { name: "Reduced motion" }).press("Space")
  await expect(page.getByTestId("motion-current")).toContainText("Reduced motion")
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")
  expect(parseFloat(await probeTransitionDuration(page))).toBeLessThan(0.01)

  await page.getByRole("radio", { name: "Full motion" }).press("Space")
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
  expect(parseFloat(await probeTransitionDuration(page))).toBeGreaterThanOrEqual(0.1)

  expect(external).toEqual([])
})

test.describe("with OS reduced motion preferred", () => {
  test.use({ reducedMotion: "reduce" })

  test("explicit Full motion wins over the OS preference (H1)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/settings/appearance")
    await expect(page.getByTestId("settings-appearance")).toBeVisible()

    // `auto` follows the OS: reduced, durations collapsed.
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")
    expect(parseFloat(await probeTransitionDuration(page))).toBeLessThan(0.01)

    await page.getByRole("radio", { name: "Full motion" }).press("Space")
    await page.reload()
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
    expect(parseFloat(await probeTransitionDuration(page))).toBeGreaterThanOrEqual(0.1)

    expect(external).toEqual([])
  })
})
