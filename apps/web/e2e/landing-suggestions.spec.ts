import { expect, test } from "@playwright/test"
import { guardExternalRequests, login } from "./helpers"

// Touch emulation for the tap below, like the mobile sheet spec (F8).
test.describe("mobile landing", () => {
  test.use({ hasTouch: true })

  test("390px landing shows full-width 52px suggestion rows or nothing, tap fills without sending", async ({
    page,
  }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })

  const suggestions = page.getByTestId("landing-suggestion")
  // The shared fake backend always seeds chats with titles, so at least one
  // row appears once the session list has loaded; poll rather than assume an
  // instant render (loading renders nothing by design).
  await expect.poll(async () => suggestions.count()).toBeGreaterThan(0)
  const count = await suggestions.count()
  expect(count).toBeLessThanOrEqual(3)

  const first = suggestions.first()
  await expect(first).toBeVisible()
  const box = await first.boundingBox()
  expect(box?.height).toBeGreaterThanOrEqual(52)
  // Full-width row inside the landing column's 16px insets (390 - 32).
  expect(box?.width).toBeGreaterThanOrEqual(350)

  const text = ((await first.textContent()) ?? "").replace(/\s+/g, " ").trim()
  expect(text.length).toBeGreaterThan(0)

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

  await first.tap()
  await expect(page.getByTestId("composer")).toHaveValue(text)
  await expect(page.getByTestId("composer")).toBeFocused()
  // Filling a draft never creates or opens a chat.
  await expect(page).toHaveURL(/\/$/)
  expect(external).toEqual([])
  })
})

test("fresh profile (no sessions) shows the empty variant without error or overflow", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  // The shared fake backend seeds chats, so the fresh-profile list is served
  // here: GET /api/sessions answering [] is exactly the state a new account
  // starts in.
  await page.route("**/api/sessions", (route) =>
    route.fulfill({ contentType: "application/json", body: "[]" }),
  )
  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })

  await expect(page.getByTestId("composer")).toBeVisible()
  await expect(page.getByTestId("landing-suggestions")).toHaveCount(0)
  await expect(page.getByTestId("landing-suggestion")).toHaveCount(0)
  await expect(page.getByRole("alert")).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
  expect(external).toEqual([])
})
