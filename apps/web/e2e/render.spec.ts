import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

// The horizontal action strip can put Send outside its viewport; a pointer
// at its mirrored coordinates can activate the microphone instead.

/**
 * The native transcript renders part text as plain paragraphs (slice 1).
 * Rich Markdown rendering (table cells, KaTeX, the code-block component and
 * Mermaid SVG) is residual until the native markdown slice lands; the raw
 * rich-prompt content itself is still verified end-to-end here.
 */
test("rich scenario renders table, math, code and mermaid", async ({ page }) => {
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
