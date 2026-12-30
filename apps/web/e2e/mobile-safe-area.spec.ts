import { expect, test, type Page } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Issue #85 (FR-33, spec 09): 360px sweep, keyboard-open composer and
 * 44px target floor measured in a real browser. Safe-area `env()` insets
 * themselves cannot be emulated here — CDP
 * `Emulation.setDeviceMetricsOverride` has no cutout parameter and
 * Playwright device descriptors carry no safe-area insets — so the
 * insets are pinned as declarations (unit audit test + the viewport
 * meta assert below) and the manual on-device check is named in
 * docs/implementation/48-safe-area-targets.md.
 */

async function expectNoHorizontalOverflow(page: Page): Promise<void> {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
}

async function boxHeight(page: Page, testID: string): Promise<number> {
  const box = await page.getByTestId(testID).boundingBox()
  expect(box, `${testID} bounding box`).not.toBeNull()
  return box!.height
}

/** Opens a chat at phone widths via the command palette. */
async function openChatFromPalette(page: Page): Promise<void> {
  await page.getByTestId("palette-open").click()
  await page.getByTestId("palette-list").getByRole("option", { name: "New chat" }).click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)
  await expect(page.getByTestId("composer")).toBeVisible()
}

test.describe("360px core flows (FR-33)", () => {
  test.use({ viewport: { width: 360, height: 740 }, hasTouch: true })

  test("no horizontal scroll on landing, chat, settings, library, images and tasks", async ({
    page,
  }) => {
    const external = guardExternalRequests(page)

    // viewport-fit=cover is what makes env(safe-area-inset-*) resolve.
    await page.goto("/")
    const viewportMeta = await page
      .locator('meta[name="viewport"]')
      .getAttribute("content")
    expect(viewportMeta).toContain("viewport-fit=cover")

    await login(page)
    // Landing (with its composer) at 360px.
    await expect(page.getByTestId("composer")).toBeVisible()
    await expectNoHorizontalOverflow(page)

    // Chat open with the composer dock.
    await openChatFromPalette(page)
    await expectNoHorizontalOverflow(page)

    // Settings sub-navigation: below lg the index lives in a drawer.
    await page.goto("/settings")
    await page.getByTestId("settings-index-trigger").click()
    await expect(page.getByTestId("settings-nav-link").first()).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.keyboard.press("Escape")

    // Library and images.
    await page.goto("/library")
    await expect(page.locator("h1", { hasText: "Library" })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.goto("/images")
    await expect(page.locator("h1").first()).toBeVisible()
    await expectNoHorizontalOverflow(page)

    // Tasks.
    await page.goto("/tasks")
    await expect(page.locator("h1", { hasText: "Tasks" })).toBeVisible()
    await expectNoHorizontalOverflow(page)

    expect(external).toEqual([])
  })
})

test.describe("keyboard-open composer at 390px", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true })

  test("composer dock stays inside the visual viewport when it shrinks", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await openChatFromPalette(page)

    // Focus the composer as a touch user would, then shrink the layout
    // viewport the way Chromium does when the software keyboard opens
    // (CDP device-metrics override is the harness's keyboard stand-in).
    await page.getByTestId("composer").locator("input, textarea").click()
    const client = await page.context().newCDPSession(page)
    try {
      await client.send("Emulation.setDeviceMetricsOverride", {
        width: 390,
        height: 500,
        deviceScaleFactor: 2,
        mobile: true,
      })
      await expect
        .poll(() => page.evaluate(() => window.visualViewport?.height ?? -1))
        .toBeLessThanOrEqual(501)

      const visualHeight = await page.evaluate(
        () => window.visualViewport?.height ?? window.innerHeight,
      )
      // Chromium updates visualViewport before Rune paints its resized dock.
      await expect(async () => {
        const composerBox = await page.getByTestId("composer").boundingBox()
        const sendBox = await page.getByTestId("send").boundingBox()
        expect(composerBox).not.toBeNull()
        expect(sendBox).not.toBeNull()
        expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(visualHeight + 1)
        expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(visualHeight + 1)
        expect(sendBox!.height).toBeGreaterThanOrEqual(44)
      }).toPass({ timeout: 5000 })
    } finally {
      await client.send("Emulation.clearDeviceMetricsOverride")
    }
    expect(external).toEqual([])
  })
})

for (const hasTouch of [true, false]) {
  test.describe(`44px target floor at desktop width (hasTouch=${hasTouch})`, () => {
    test.use({ viewport: { width: 1280, height: 800 }, hasTouch })

    test("shell, sidebar and session controls are at least 44px tall", async ({ page }) => {
      const external = guardExternalRequests(page)
      await page.goto("/")
      await login(page)
      await startChat(page)

      // Native Rune controls keep the 44pt floor on fine and coarse pointers.
      for (const testID of ["palette-open", "new-chat", "nav-tasks", "send"]) {
        expect(await boxHeight(page, testID), testID).toBeGreaterThanOrEqual(44)
      }
      const sessionBox = await page
        .locator('a[data-testid="session-item"][aria-current="page"]')
        .boundingBox()
      expect(sessionBox).not.toBeNull()
      expect(sessionBox!.height).toBeGreaterThanOrEqual(44)
      expect(external).toEqual([])
    })
  })
}
