import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, storedKey, submitLogin } from "./helpers"

/**
 * Settings sub-views (#78, MV-01) against the fake backend: deep-link return
 * after login, no horizontal overflow at phone and desktop widths, the
 * reduced-motion toggle collapsing computed durations, the browser-local
 * default model surviving a reload, and Personalization at its Agents seat.
 */
const SUBVIEWS = [
  { path: "/settings/models", testid: "rune-models" },
  { path: "/settings/agents", testid: "rune-agents" },
  { path: "/settings/appearance", testid: "rune-appearance" },
  { path: "/settings/data", testid: "rune-data" },
  { path: "/settings/connectors", testid: "settings-connectors" },
  // Flipped to Rune (#165): the sub-view is an island inside the layout.
  { path: "/settings/notifications", testid: "rune-notifications" },
] as const

test.beforeEach(async ({ page }) => {
  // Headless Chromium has no WebGPU adapter: Rune renders through its CPU
  // rasterizer, which must be requested explicitly.
  await page.addInitScript(() => {
    const host = globalThis as { RUNE_CPU_FIRST?: string }
    host.RUNE_CPU_FIRST = "only"
  })
})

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
  await expect(page.getByTestId("rune-models")).toBeVisible()
  expect(external).toEqual([])
})

test("Connectors shows admin-only Google status without Retry", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.route("**/api/apps", (route) => route.fulfill({ json: {
    available: true,
    servers: [{ name: "openchat-gmail", title: "Gmail", status: "connected" }],
    skills: [],
  } }))
  await page.route("**/api/auth/google/status", (route) => route.fulfill({
    status: 403, json: { error: { code: "forbidden" } },
  }))
  await page.goto("/settings/connectors")
  await expect(page.getByTestId("connectors-google-announcement")).toHaveText(
    "Google status is available only to administrators.",
  )
  await expect(page.getByTestId("connector-row")).toContainText("Unknown status")
  await expect(page.getByTestId("connectors-google-retry")).toHaveCount(0)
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
        await expect(
          page.locator('[data-rune-island="openchat-connectors"]'),
        ).toHaveCount(0)
      }
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth,
      )
      expect(overflow, `${subview.path} at ${width}px`).toBeLessThanOrEqual(0)
    }
    expect(external).toEqual([])
  })
}

test("the reduced-motion toggle collapses computed transition durations", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/appearance")
  await expect(page.getByTestId("rune-appearance")).toBeVisible()
  await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-appearance"]')).toHaveAttribute("data-rune-status", "ready", {
    timeout: 60_000,
  })

  const probeDuration = () =>
    page.evaluate(() => {
      const element = document.createElement("div")
      element.className = "transition-[width] duration-100"
      document.body.appendChild(element)
      const duration = getComputedStyle(element).transitionDuration
      element.remove()
      return duration
    })

  // Default (`auto`, no OS preference in this harness): full-length motion.
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
  expect(parseFloat(await probeDuration())).toBeGreaterThanOrEqual(0.1)

  // The motion controls live in the Rune Appearance island now (#165),
  // whose switches the accessibility mirror cannot operate: seed the
  // persisted setting and reload, exactly what a switch stores.
  await page.evaluate(
    (key) => window.localStorage.setItem(key, "reduce"),
    storedKey("openchat.motion"),
  )
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")
  expect(parseFloat(await probeDuration())).toBeLessThan(0.01)

  await page.evaluate(
    (key) => window.localStorage.setItem(key, "no-preference"),
    storedKey("openchat.motion"),
  )
  await page.reload()
  await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
  expect(parseFloat(await probeDuration())).toBeGreaterThanOrEqual(0.1)

  expect(external).toEqual([])
})

test("the shared-memory switch persists across a reload and is restored", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/agents")
  const toggle = page.getByTestId("memory-settings-shared")
  await expect(toggle).toBeChecked()
  try {
    await toggle.click()
    await expect(toggle).not.toBeChecked()
    await expect(page.getByTestId("memory-settings-status")).toHaveText("Memory setting saved.")

    await page.reload()
    await expect(page.getByTestId("memory-settings-shared")).not.toBeChecked()
  } finally {
    // Restore even when an assertion above failed: the specs share this
    // memory directory, so a left-off switch would change their behaviour.
    await page.goto("/settings/agents")
    const restored = page.getByTestId("memory-settings-shared")
    await expect(restored).toBeVisible()
    if (!(await restored.isChecked())) await restored.click()
    await expect(restored).toBeChecked()
  }
  expect(external).toEqual([])
})

test("the models default for new chats persists across a reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.goto("/settings/models")
  await expect(page.getByTestId("rune-models")).toBeVisible()
  // The Rune Models island owns the default control now (#165), and its
  // buttons are not distinguishable through the accessibility mirror: seed
  // the persisted completion exactly as the control stores it.
  await page.evaluate(
    (key) => window.localStorage.setItem(key, JSON.stringify({ model: "fake/echo", variant: null, agent: null })),
    storedKey("openchat.completion"),
  )

  await page.reload()
  await expect(page.getByText("Default on this browser", { exact: true })).toBeVisible()
  expect(external).toEqual([])
})

test.describe("with OS reduced motion preferred", () => {
  test.use({ reducedMotion: "reduce" })

  test("explicit Full motion wins over the OS preference (H1)", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.goto("/settings/appearance")
    await expect(page.getByTestId("rune-appearance")).toBeVisible()
    await expect(page.locator('[data-testid="rune-surface"][data-rune-island="openchat-appearance"]')).toHaveAttribute("data-rune-status", "ready", {
      timeout: 60_000,
    })

    const probeDuration = () =>
      page.evaluate(() => {
        const element = document.createElement("div")
        element.className = "transition-[width] duration-100"
        document.body.appendChild(element)
        const duration = getComputedStyle(element).transitionDuration
        element.remove()
        return duration
      })

    // `auto` follows the OS: reduced, durations collapsed.
    await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")
    expect(parseFloat(await probeDuration())).toBeLessThan(0.01)

    // Explicit Full must override the OS media query, not just set the
    // flag. The island owns the switch (#165), so seed and reload.
    await page.evaluate(
      (key) => window.localStorage.setItem(key, "no-preference"),
      storedKey("openchat.motion"),
    )
    await page.reload()
    await expect(page.locator("html")).toHaveAttribute("data-motion", "full")
    expect(parseFloat(await probeDuration())).toBeGreaterThanOrEqual(0.1)

    expect(external).toEqual([])
  })
})

test("personalization lives at /settings/agents and the legacy anchor lands there", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.goto("/settings#custom-rules")
  await expect(page).toHaveURL(/\/settings\/agents#custom-rules$/)
  await expect(page.getByTestId("rules-editor")).toBeAttached()
  await expect(page.getByTestId("instructions-editor")).toBeVisible()
  expect(external).toEqual([])
})
