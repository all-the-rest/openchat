import { expect, test } from "./native-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * Mobile core flow (issue #8, spec 04 / spec 09): on a phone-sized viewport the
 * chat must not scroll horizontally, and the reduce-motion guard must collapse
 * animation/transition durations. The boot bridge mirrors the OS preference in
 * `<html data-motion="reduced">` and the stylesheet collapses all durations.
 */
test.use({
  viewport: { width: 390, height: 844 },
  reducedMotion: "reduce",
  hasTouch: true,
})

test("mobile chat fits the viewport and honours reduced motion", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)

  // At a phone width the sidebar is collapsed, so create the chat through the
  // command palette. Its New chat action uses the same session mutation as
  // the sidebar button.
  await page.getByTestId("palette-open").click()
  await page.getByTestId("palette-list").getByRole("option", { name: "New chat" }).click()
  await expect(page).toHaveURL(/\/c\/[^/]+$/)
  await expect(page.getByTestId("composer")).toBeVisible()

  const noHorizontalScroll = await page.evaluate(
    () => document.documentElement.scrollWidth <= window.innerWidth,
  )
  expect(noHorizontalScroll).toBe(true)

  await expect(page.locator("html")).toHaveAttribute("data-motion", "reduced")
  const rootDuration = await page.evaluate(() => {
    const mirror = document.querySelector("[data-rune-a11y]")
    return mirror ? getComputedStyle(mirror).transitionDuration : null
  })
  expect(rootDuration).not.toBeNull()
  expect(parseFloat(rootDuration!)).toBeLessThan(0.01)

  // The global reduce guard also collapses utility animation/transition
  // durations; a synthetic probe keeps that rule under test.
  const pillDurations = await page.evaluate(() => {
    const element = document.createElement("div")
    element.className = "animate-pulse transition-[width] duration-100"
    document.body.appendChild(element)
    const style = getComputedStyle(element)
    const result = {
      animation: style.animationDuration,
      transition: style.transitionDuration,
    }
    element.remove()
    return result
  })
  expect(parseFloat(pillDurations.animation)).toBeLessThan(0.01)
  expect(parseFloat(pillDurations.transition)).toBeLessThan(0.01)

  expect(external).toEqual([])
})
