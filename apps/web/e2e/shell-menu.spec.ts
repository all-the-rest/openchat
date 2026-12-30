import { expect, test } from "./native-fixture"
import { expectRuneFocus, guardExternalRequests, login } from "./helpers"

/**
 * Browser coverage of the native command palette (spec 02). Below 1024 px the
 * palette carries the navigation commands the collapsed sidebar would
 * otherwise be the only home for.
 *
 * The suite runs one phone viewport; the bar's 320 px budget gets its own test
 * because that is the narrowest width the design promises to keep on one row.
 */
test.use({ viewport: { width: 390, height: 844 } })

test("the palette carries the navigation commands", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)

  const trigger = page.getByTestId("palette-open")
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveRole("button")

  await trigger.click()
  const dialog = page.getByTestId("command-palette")
  await expect(dialog).toBeVisible()
  await expect(dialog).toHaveRole("dialog")
  const list = page.getByTestId("palette-list")
  await expect(list).toHaveRole("listbox")

  await expect(page.getByRole("option", { name: "Go to apps" })).toBeVisible()
  await expect(page.getByTestId("palette-list").getByRole("option", { name: "New chat" })).toBeVisible()
  await expect(page.getByRole("option", { name: "Go to settings" })).toBeVisible()
  // The session list stays in the sidebar, not in the actions list.
  await expect(page.locator('[data-testid="command-palette"] [data-testid="session-item"]')).toHaveCount(0)

  // Escape closes it and hands focus back to the trigger.
  await page.keyboard.press("Escape")
  await expect(dialog).toHaveCount(0)
  await expectRuneFocus(trigger)

  expect(external).toEqual([])
})

test("the palette reaches /apps and closes itself", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await login(page)

  await page.getByTestId("palette-open").click()
  await page.getByTestId("palette-list").getByRole("option", { name: "Go to apps" }).press("Enter")
  await expect(page).toHaveURL(/\/apps$/)
  await expect(page.locator("h1", { hasText: "Apps" })).toBeVisible()
  await expect(page.getByTestId("command-palette")).toHaveCount(0)

  expect(external).toEqual([])
})

test("the bar stays on one row at 320 px with the palette open", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 320, height: 640 })

  const trigger = page.getByTestId("palette-open")
  await expect(trigger).toBeVisible()
  await expect(page.getByTestId("app-bar")).toBeVisible()

  const noHorizontalScroll = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )
  expect(noHorizontalScroll).toBe(true)

  await trigger.click()
  const dialog = page.getByTestId("command-palette")
  await expect(dialog).toBeVisible()
  const box = await dialog.boundingBox()
  expect(box).not.toBeNull()
  expect(box!.x).toBeGreaterThanOrEqual(0)
  expect(box!.x + box!.width).toBeLessThanOrEqual(320)

  expect(external).toEqual([])
})
