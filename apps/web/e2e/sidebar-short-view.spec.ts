import { expect, test } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * A phone in landscape (390x480) must keep the chat list reachable: the
 * sidebar scrolls as one column instead of squeezing the session list (and
 * its Pinned section) down to a few pixels, where the Pinned toggle could
 * never be brought into view (#80, flake evidence in #151).
 */
test.use({ viewport: { width: 390, height: 480 }, hasTouch: true })

test("the pinned section stays operable on a short phone viewport", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.getByTestId("palette-open").click()
  await page.getByTestId("palette-list").getByRole("option", { name: "New chat" }).click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)

  await page.getByTestId("session-toggle").press("Enter")
  const activeRow = page.locator('a[data-testid="session-item"][aria-current="page"]')
  await activeRow.locator('xpath=following-sibling::button[@data-testid="session-row-menu"][1]').press("Enter")
  await page.getByTestId("session-row-pin").press("Enter")

  const toggle = page.getByTestId("session.pinned")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  // The canvas scrolls, not its DOM automation mirror.
  const viewport = page.viewportSize()!
  await page.mouse.move(120, 240)
  const initial = (await toggle.boundingBox())!
  await page.mouse.wheel(0, initial.y - viewport.height / 2)
  await expect(async () => {
    const box = (await toggle.boundingBox())!
    expect(box.x).toBeGreaterThanOrEqual(0)
    expect(box.y).toBeGreaterThanOrEqual(0)
    expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
    expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
  }).toPass({ timeout: 5000 })
  await toggle.tap()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")

  expect(external).toEqual([])
})
