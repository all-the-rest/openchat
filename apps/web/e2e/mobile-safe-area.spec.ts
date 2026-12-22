import { expect, test, type Page } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Issue #85 (FR-33, spec 09): 360px sweep, keyboard-open composer and
 * coarse-pointer 44px targets measured in a real browser. Safe-area
 * `env()` insets themselves cannot be emulated here — CDP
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

/** Opens a chat at phone widths via the app-bar menu (390px pattern). */
async function openChatFromAppBar(page: Page): Promise<void> {
  await page.getByTestId("app-bar-menu").click()
  await page.getByTestId("app-bar-menu-panel").getByTestId("menu-new-chat").click()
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
    await openChatFromAppBar(page)
    await expectNoHorizontalOverflow(page)

    // Settings sub-navigation: below lg the index lives in a drawer (#214).
    await page.goto("/settings")
    await page.getByTestId("settings-index-trigger").click()
    await expect(page.getByTestId("settings-nav-link").first()).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.keyboard.press("Escape")

    // Library and images.
    await page.goto("/library")
    await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible()
    await expectNoHorizontalOverflow(page)
    await page.goto("/images")
    await expect(page.locator("h1").first()).toBeVisible()
    await expectNoHorizontalOverflow(page)

    // Tasks.
    await page.goto("/tasks")
    await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible()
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
    await openChatFromAppBar(page)

    // Focus the composer as a touch user would, then shrink the layout
    // viewport the way Chromium does when the software keyboard opens
    // (CDP device-metrics override is the harness's keyboard stand-in).
    await page.getByTestId("composer").click()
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
      const composerBox = await page.getByTestId("composer").boundingBox()
      const sendBox = await page.getByTestId("send").boundingBox()
      expect(composerBox).not.toBeNull()
      expect(sendBox).not.toBeNull()
      // The dock (and its send target) sit above the keyboard area:
      // their bottoms are inside the shrunken visual viewport.
      expect(composerBox!.y + composerBox!.height).toBeLessThanOrEqual(visualHeight + 1)
      expect(sendBox!.y + sendBox!.height).toBeLessThanOrEqual(visualHeight + 1)
      expect(sendBox!.height).toBeGreaterThanOrEqual(44)
    } finally {
      await client.send("Emulation.clearDeviceMetricsOverride")
    }
    expect(external).toEqual([])
  })
})

test.describe("coarse-pointer targets at desktop width", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: true })

  test("header, sidebar and session controls render at least 44px tall", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await startChat(page)

    // The F12-deferred pass: coarse pointers keep 44px header targets
    // at ≥1024px instead of dropping to the dense fine-pointer height.
    for (const testID of [
      "palette-open",
      "app-settings",
      "chat-menu",
      "usage-trigger",
      "new-chat",
      "nav-tasks",
    ]) {
      expect(await boxHeight(page, testID), testID).toBeGreaterThanOrEqual(44)
    }
    // Scoped like startChat's own assertion: the shared fake seeds other
    // chats from parallel specs, so unscoped `session-item` strict-modes.
    const sessionBox = await page
      .locator('[data-testid="session-item"][aria-current="page"]')
      .boundingBox()
    expect(sessionBox).not.toBeNull()
    expect(sessionBox!.height).toBeGreaterThanOrEqual(44)
    expect(external).toEqual([])
  })
})

test.describe("fine-pointer density is unchanged", () => {
  test.use({ viewport: { width: 1280, height: 800 }, hasTouch: false })

  test("header icon buttons stay at the dense fine-pointer height", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await startChat(page)
    expect(await boxHeight(page, "palette-open")).toBeLessThan(44)
    expect(await boxHeight(page, "chat-menu")).toBeLessThan(44)
    expect(external).toEqual([])
  })
})
