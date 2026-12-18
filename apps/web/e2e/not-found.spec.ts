import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

async function expectNoHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
}

test("unknown deep link at 390px renders the not-found view at its URL; primary lands on /", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })

  await page.goto("/no-such-page")

  const heading = page.getByRole("heading", { name: "Page not found", level: 1 })
  await expect(heading).toBeVisible()
  await expect(heading).toBeFocused()
  await expect(page.getByText("The page /no-such-page does not exist or has moved.")).toBeVisible()
  // No silent redirect: the address stays on the unknown path.
  await expect(page).toHaveURL(/\/no-such-page$/)
  await expect(page).toHaveTitle("Page not found")
  // The app shell stays mounted around the view.
  await expect(page.getByTestId("app-bar")).toBeVisible()
  await expectNoHorizontalOverflow(page)

  await page.getByRole("link", { name: "Start a new chat" }).click()
  await expect(page).toHaveURL(/\/$/)
  await expect(page.getByTestId("composer")).toBeVisible()
  await expect(page).toHaveTitle("OpenChat")
  expect(external).toEqual([])
})

test("unknown deep link at 1280px renders the not-found view; secondary lands on /search", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 1280, height: 800 })

  await page.goto("/no-such-page")

  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible()
  await expect(page).toHaveURL(/\/no-such-page$/)
  await expect(page).toHaveTitle("Page not found")
  await expectNoHorizontalOverflow(page)

  await page.getByRole("link", { name: "Search chats" }).click()
  await expect(page).toHaveURL(/\/search$/)
  await expect(page.getByLabel("Search term")).toBeVisible()
  expect(external).toEqual([])
})

test("unauthenticated unknown deep link returns to the not-found view after login", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/no-such-page?from=roundtrip#part")

  // Logged out: diverted to the login form, original path preserved.
  await expect(page).toHaveURL(/\/login$/)
  await page.getByTestId("login-email").fill("owner@localhost")
  await page.getByTestId("login-password").fill("test-password")
  await page.getByTestId("login-submit").click()

  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible()
  // Final URL retains pathname, search and hash — not just the pathname.
  await expect(page).toHaveURL(/\/no-such-page\?from=roundtrip#part$/)
  await expect(page).toHaveTitle("Page not found")
  await expectNoHorizontalOverflow(page)
  expect(external).toEqual([])
})

test("a very long unknown path at 390px is bounded in the echo and cannot overflow", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })

  const longPath = `/${"x".repeat(200)}`
  await page.goto(longPath)

  await expect(page.getByRole("heading", { name: "Page not found", level: 1 })).toBeVisible()
  const description = await page.getByText(/does not exist or has moved/).textContent()
  expect(description).toContain("…")
  expect(description).not.toContain("x".repeat(81))
  await expect(page).toHaveURL(new RegExp(`${longPath}$`))
  await expectNoHorizontalOverflow(page)
  expect(external).toEqual([])
})
