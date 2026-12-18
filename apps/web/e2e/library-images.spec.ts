import { ArtifactSigner } from "@openchat/contracts/artifacts/sign"
import { expect, test } from "@playwright/test"
import {
  E2E_ARTIFACT_HOST_URL,
  E2E_IMAGE_ID,
  E2E_IMAGE_TITLE,
  E2E_ARTIFACT_SIGNING_KEY,
} from "./artifact-fixture"
import { guardExternalRequests, login } from "./helpers"

/**
 * `/library` and `/images` (#83) against the fake backend plus the seeded
 * artifact store. The scroll test intercepts the list read with fabricated
 * filler images (signed for fabricated ids, so the artifact host 404s them):
 * their tiles still occupy the fixed aspect box, which is exactly the layout
 * stability under test, while the one real seeded image opens the real viewer.
 */

async function expectNoHorizontalOverflow(page: import("@playwright/test").Page) {
  const overflow = await page.evaluate(() => ({
    scrollWidth: document.documentElement.scrollWidth,
    innerWidth: window.innerWidth,
  }))
  expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth)
}

function signedImage(id: string, title: string) {
  const exp = Math.floor(Date.now() / 1000) + 900
  const sig = new ArtifactSigner({ key: E2E_ARTIFACT_SIGNING_KEY }).sign(id, exp)
  return {
    id,
    title,
    bytes: 1024,
    createdAt: "2026-11-18T12:00:00.000Z",
    mime: "image/png",
    url: `${E2E_ARTIFACT_HOST_URL}/a/${id}?exp=${exp}&sig=${sig}`,
    expiresAt: new Date(exp * 1000).toISOString(),
  }
}

test("/library deep link renders sections at 390px and 1280px; /artifacts aliases to it", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/library")
  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible()
  await expect(page.getByTestId("library-documents")).toBeVisible()
  await expect(page.getByTestId("artifact-gallery")).toBeVisible()
  await expect(page.getByTestId("library-view-all-images")).toHaveAttribute("href", "/images")
  await expectNoHorizontalOverflow(page)

  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible()
  await expectNoHorizontalOverflow(page)

  // The pre-#83 address redirects (replace) to the canonical seat, not a 404.
  await page.goto("/artifacts")
  await expect(page).toHaveURL(/\/library$/)
  await expect(page.getByRole("heading", { level: 1, name: "Library" })).toBeVisible()
  expect(external).toEqual([])
})

test("/images gallery at 390px keeps a stable thumbnail aspect and restores scroll from the viewer", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  const fillers = Array.from({ length: 24 }, (_, index) =>
    signedImage(String(index + 1).padStart(64, "0"), `Filler ${index + 1}`),
  )
  const real = signedImage(E2E_IMAGE_ID, E2E_IMAGE_TITLE)
  await page.route(/\/api\/artifacts$/, async (route) => {
    await route.fulfill({
      contentType: "application/json",
      body: JSON.stringify([...fillers, real]),
    })
  })

  await page.goto("/")
  await login(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/images")

  await expect(page.getByRole("heading", { level: 1, name: "Images" })).toBeVisible()
  const items = page.getByTestId("artifact-gallery-item")
  await expect(items).toHaveCount(25)
  await expectNoHorizontalOverflow(page)

  const realItem = items.nth(24)
  const thumb = page.getByTestId("artifact-gallery-image").nth(24)
  const ratio = await thumb.evaluate((element) => {
    const rect = element.getBoundingClientRect()
    return rect.width / rect.height
  })
  expect(ratio).toBeGreaterThan(1.28)
  expect(ratio).toBeLessThan(1.39)

  // Scroll the page-owned container (the window itself never scrolls in the
  // shell) until the real thumbnail is centred, and wait for the position to
  // be recorded before opening the viewer.
  await realItem.evaluate((element) => element.scrollIntoView({ block: "center" }))
  await page.waitForFunction(
    () => Number(window.sessionStorage.getItem("openchat.scroll.images") ?? 0) > 0,
  )
  const scrolledTo = await page.evaluate(
    () => document.querySelector('[data-testid="images-scroll"]')?.scrollTop ?? 0,
  )
  expect(scrolledTo).toBeGreaterThan(1000)

  await realItem.click()
  await expect(page).toHaveURL(new RegExp(`/artifacts/${E2E_IMAGE_ID}$`))
  await expect(page.getByTestId("artifact-image")).toBeVisible()

  await page.getByTestId("artifact-back").click()
  await expect(page).toHaveURL(/\/images$/)
  await expect(page.getByRole("heading", { level: 1, name: "Images" })).toBeVisible()
  await expect.poll(
    async () =>
      page.evaluate(
        () => document.querySelector('[data-testid="images-scroll"]')?.scrollTop ?? 0,
      ),
    { timeout: 10_000 },
  ).toBeGreaterThan(scrolledTo - 80)
  const restored = await page.evaluate(
    () => document.querySelector('[data-testid="images-scroll"]')?.scrollTop ?? 0,
  )
  expect(Math.abs(restored - scrolledTo)).toBeLessThanOrEqual(80)
  expect(external).toEqual([])
})

test("unauthenticated /images returns to /images after login", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/images")

  await expect(page).toHaveURL(/\/login$/)
  await page.getByTestId("login-email").fill("owner@localhost")
  await page.getByTestId("login-password").fill("test-password")
  await page.getByTestId("login-submit").click()

  await expect(page).toHaveURL(/\/images$/)
  await expect(page.getByRole("heading", { level: 1, name: "Images" })).toBeVisible()
  await expect(page.getByTestId("artifact-gallery-item")).toHaveCount(1)
  await expectNoHorizontalOverflow(page)
  expect(external).toEqual([])
})
