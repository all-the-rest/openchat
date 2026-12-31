import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Chat share links (#58): the owner mints one link in the transcript header,
 * an anonymous browser reads the chat through it, and revoking ends it. The
 * public route never bounces to the login page.
 */
test("a shared chat is readable anonymously until the link is revoked", async ({
  page,
  browser,
}) => {
  guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)

  const text = `shared hello ${Date.now()}`
  await page.getByTestId("composer").fill(text)
  await page.getByTestId("send").click()
  await expect(page.getByTestId("composer")).toBeEnabled()

  await page.getByTestId("share-chat").click()
  await page.getByRole("button", { name: "Create a share link" }).click()
  const url = await page.getByTestId("share-chat-url").inputValue()
  expect(url).toContain("/shared/")

  // A fresh browser context: no cookie, no session.
  const anonymous = await browser.newPage()
  await anonymous.goto(url)
  await expect(anonymous.getByTestId("shared-chat")).toBeVisible()
  await expect(anonymous.getByText(text)).toBeVisible()
  await expect(anonymous.getByTestId("composer")).toHaveCount(0)

  // Revoking ends the read; the viewer stays on the public route.
  await page.getByTestId("share-chat-revoke").click()
  await expect(page.getByTestId("share-chat-idle")).toBeVisible()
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
  await expect(page.getByRole("heading", { name: "This link is not available" })).toBeVisible()
})
