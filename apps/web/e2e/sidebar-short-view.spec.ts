import { expect, test } from "@playwright/test"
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

  await page.getByTestId("app-bar-menu").click()
  await page.getByTestId("app-bar-menu-panel").getByTestId("menu-new-chat").click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)

  await page.getByTestId("chat-menu").click()
  await page.getByTestId("chat-pin").click()
  await expect(page.getByTestId("chat-menu-status")).toHaveText("Chat pinned.")

  await page.getByTestId("sidebar-toggle").click()
  await expect(page.locator("#app-sidebar")).toBeVisible()
  const toggle = page.getByTestId("sidebar-pinned-toggle")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")

  expect(external).toEqual([])
})
