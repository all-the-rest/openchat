import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

// The horizontal action strip can put Send outside its viewport; a pointer
// at its mirrored coordinates can activate the microphone instead.

/** The mixed rich scenario contains reasoning, tool output, math and a
 * diagram. The initial static slice leaves that whole message literal.
 */
test("mixed rich scenario keeps readable literal source", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  const transcript = page.getByTestId("chat-transcript")
  await page.getByTestId("composer").locator("input, textarea").fill("rich: show the rendering")
  await page.getByTestId("send").press("Enter")

  const assistant = transcript.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("## Fake backend overview", { timeout: 60_000 })
  await expect(assistant).toContainText("| Part | Purpose | Rendered |")
  await expect(assistant).toContainText("export function greet(name: string): string {")
  await expect(assistant).toContainText("\\int_0^1 x^2")
  await expect(assistant).toContainText("flowchart LR")
  await expect(assistant).toContainText("README contents")

  expect(external).toEqual([])
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`static Markdown has a native heading and literal fenced source at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await page.goto("/")
    await login(page)
    await startChat(page)
    await page.getByTestId("composer").locator("input, textarea").fill("static-gfm: show simple formatting")
    await page.getByTestId("send").press("Enter")

    const assistant = page.getByTestId("chat-transcript").getByTestId("message-assistant").last()
    await expect(assistant.getByRole("heading", { name: "Static GFM summary", exact: true })).toBeVisible({ timeout: 60_000 })
    await expect(assistant).not.toContainText("## Static GFM summary")
    await expect(assistant).toContainText("Ordinary formatting")
    await expect(assistant).toContainText("Quantity")
    await expect(assistant).toContainText("Apples")
    await expect(assistant).toContainText("<strong>Example HTML</strong>")
    await expect(assistant).toContainText('<Card title="Example JSX" />')
  })
}
