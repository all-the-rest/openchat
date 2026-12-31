import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

test("rich scenario renders table, math, code and mermaid", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  const transcript = page.getByTestId("transcript")
  await page.getByTestId("composer").fill("rich: show the rendering")
  await page.getByTestId("send").click()

  const assistant = transcript.getByTestId("message-assistant").last()
  await expect(assistant.getByRole("cell").first()).toBeVisible()
  await expect(assistant.locator(".katex").first()).toBeVisible()
  // The language label belongs to the first code block; a plain text match
  // would turn strict-mode ambiguous as soon as a second block appears.
  await expect(assistant.locator("figcaption").first()).toContainText("ts")
  await expect(assistant.getByTestId("mermaid").locator("svg").first()).toBeVisible()

  expect(external).toEqual([])
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`static Markdown has a heading and literal fenced source at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto("/")
    await login(page)
    await startChat(page)
    await page.getByTestId("composer").fill("static-gfm: show simple formatting")
    await page.getByTestId("send").press("Enter")

    const assistant = page.getByTestId("transcript").getByTestId("message-assistant").last()
    await expect(assistant.getByRole("heading", { name: "Static GFM summary", exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(assistant).not.toContainText("## Static GFM summary")
    await expect(assistant).toContainText("Ordinary formatting")
    await expect(assistant).toContainText("Quantity")
    await expect(assistant).toContainText("Apples")
    await expect(assistant).toContainText("<strong>Example HTML</strong>")
    await expect(assistant).toContainText('<Card title="Example JSX" />')
  })
}
