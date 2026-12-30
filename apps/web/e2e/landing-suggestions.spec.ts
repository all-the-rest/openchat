import { expect, test } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"

// Touch emulation for the tap below, like the mobile sheet spec (F8).
test.describe("mobile landing", () => {
  test.use({ hasTouch: true })

  test("390px landing shows the empty suggestion variant; draft fill never sends", async ({
    page,
  }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.setViewportSize({ width: 390, height: 844 })

    // Native `history::landing` renders no suggestion rows yet; the "or
    // nothing" branch is the active contract with a touch-sized composer.
    // Narrow Home replaces the wide composer's mirror. Measure one live
    // mobile box, not the still-visible desktop node during the resize.
    const dock = page.getByTestId("composer")
    await expect(dock).toBeVisible()
    await expect(async () => {
      const box = await dock.boundingBox()
      expect(box).not.toBeNull()
      expect(box!.height).toBeGreaterThanOrEqual(44)
      expect(box!.width).toBeGreaterThanOrEqual(350)
      expect(box!.width).toBeLessThanOrEqual(390)
    }).toPass({ timeout: 5000 })
    await expect(page.getByTestId("landing-suggestions")).toHaveCount(0)
    await expect(page.getByTestId("landing-suggestion")).toHaveCount(0)

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }))
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)

    const composer = page.getByTestId("composer").locator("input, textarea")
    await composer.fill("Draft without sending")
    await expect(composer).toBeFocused()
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
  // Rune keeps an empty assertive live region mounted even on success.
  await expect(page.getByRole("alert").filter({ hasText: /\S/ })).toHaveCount(0)
  await expect(page).toHaveURL(/\/$/)

  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
  expect(external).toEqual([])
})
