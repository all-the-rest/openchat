import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat, storedKey } from "./helpers"

test("a session draft survives reload and is available on first load in another tab", async ({
  page,
  context,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)
  const composer = page.getByTestId("composer")
  await composer.fill("kept across reload")
  await page.reload()
  await expect(page.getByTestId("composer")).toHaveValue("kept across reload")

  const otherTab = await context.newPage()
  const otherExternal = guardExternalRequests(otherTab)
  await otherTab.goto(`/c/${sessionID}`)
  await expect(otherTab.getByTestId("composer")).toHaveValue("kept across reload")

  expect(external).toEqual([])
  expect(otherExternal).toEqual([])
})

test("clearing or sending a draft remains cleared after reload", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)
  const composer = page.getByTestId("composer")

  await composer.fill("clear this")
  await composer.press("ControlOrMeta+a")
  await composer.press("Backspace")
  await expect.poll(() =>
    page.evaluate((key) => localStorage.getItem(key), storedKey(`openchat.draft.${sessionID}`)),
  ).toBeNull()
  await page.reload()
  await expect(page.getByTestId("composer")).toHaveValue("")

  await page.getByTestId("composer").fill("send this")
  await page.getByTestId("send").click()
  await expect(page.getByTestId("composer")).toHaveValue("")
  await expect.poll(() =>
    page.evaluate((key) => localStorage.getItem(key), storedKey(`openchat.draft.${sessionID}`)),
  ).toBeNull()
  await page.reload()
  await expect(page.getByTestId("composer")).toHaveValue("")
  expect(external).toEqual([])
})
