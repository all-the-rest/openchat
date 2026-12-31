import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

test("returning to an open chat reconciles the transcript without duplicating a turn", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionId = await startChat(page)
  await page.getByTestId("composer").fill("foreground reconciliation")
  await page.getByTestId("send").press("Enter")
  const assistants = page.getByTestId("message-assistant")
  await expect(assistants.last()).toContainText("Hello from the deterministic fake backend.")
  await expect(page.getByTestId("stop")).toBeHidden()

  const response = page.waitForResponse(r =>
    new URL(r.url()).pathname === `/api/sessions/${sessionId}/messages/page` &&
      !new URL(r.url()).searchParams.has("before"),
  )
  // Exercise the real provider lifecycle without actual network interruption.
  await page.evaluate(() => {
    window.dispatchEvent(new Event("pagehide"))
    window.dispatchEvent(new Event("pageshow"))
  })
  expect((await response).ok()).toBe(true)
  await expect(assistants).toHaveCount(1)
  await expect(assistants.last()).toContainText("Hello from the deterministic fake backend.")
  await expect(page.getByTestId("composer")).toBeEnabled()
  expect(external).toEqual([])
})
