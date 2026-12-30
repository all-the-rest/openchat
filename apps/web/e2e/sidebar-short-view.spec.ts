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
  await page.getByRole("option", { name: "New chat" }).click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)

  await page.getByTestId("session-toggle").click()
  const activeRow = page.locator('a[data-testid="session-item"][aria-current="page"]')
  await activeRow.locator('xpath=../..').getByTestId("session-row-menu").click()
  await page.getByTestId("session-row-pin").click()

  const toggle = page.getByTestId("session.pinned")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")

  expect(external).toEqual([])
})
