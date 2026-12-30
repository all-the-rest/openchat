import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, runeInit, startChat } from "./helpers"

/**
 * Chat share links (#58): the owner mints one link through the authenticated
 * BFF (native chat has no share-link button yet), an anonymous browser reads
 * the chat through it, and revoking ends it. The public route never bounces
 * to the login page.
 */
test("a shared chat is readable anonymously until the link is revoked", async ({
  page,
  browser,
}) => {
  guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  const text = `shared hello ${Date.now()}`
  await page.getByTestId("composer").locator("input, textarea").fill(text)
  await page.getByTestId("send").press("Enter")
  await expect(page.getByTestId("composer")).toBeEnabled()

  const created = await page.request.post(`/api/sessions/${sessionID}/share`, { data: {} })
  expect(created.ok()).toBe(true)
  const { url, id } = (await created.json()) as { url: string; id: string }
  expect(url).toContain("/shared/")

  // A fresh browser context: no cookie, no session.
  const anonymous = await browser.newPage()
  await runeInit(anonymous)
  await anonymous.goto(url)
  await expect(anonymous.getByTestId("shared-chat")).toBeVisible()
  await expect(anonymous.getByText(text)).toBeVisible()
  await expect(anonymous.getByTestId("composer")).toHaveCount(0)

  // Revoking ends the read; the viewer stays on the public route.
  const revoked = await page.request.delete(`/api/shares/${id}`, { data: {} })
  expect(revoked.ok()).toBe(true)
  await anonymous.reload()
  await expect(anonymous.getByTestId("shared-chat-unavailable")).toBeVisible()
  await expect(anonymous).toHaveURL(/\/shared\//)
  await anonymous.close()
})

test("an unknown share token shows the unavailable note, not a login", async ({ page }) => {
  guardExternalRequests(page)
  await page.goto("/shared/not-a-real-token")
  await expect(page.getByTestId("shared-chat-unavailable")).toBeVisible()
  await expect(page).toHaveURL(/\/shared\/not-a-real-token$/)
  await expect(page.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: "This link is not available" })).toBeVisible()
})
