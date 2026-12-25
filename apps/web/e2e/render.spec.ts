import { expect, test, type Locator } from "@playwright/test"
import { guardExternalRequests, login, runeInit, startChat } from "./helpers"

/** The first code block island in the assistant's transcript. */
function codeBlock(assistant: Locator): Locator {
  return assistant
    .locator('[data-testid="rune-surface"][data-rune-island="openchat-code-block"]')
    .first()
}

test("rich scenario renders table, math, code and mermaid", async ({ page }) => {
  const external = guardExternalRequests(page)
  // The chat surface mounts Rune islands (composer strip, action rows, code
  // blocks); CPU rasterizer via runeInit keeps headless CI deterministic.
  await runeInit(page)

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

  // The code block is the `openchat-code-block` Rune island; its language
  // label, code text and chrome buttons come from the web accessibility mirror.
  const block = codeBlock(assistant)
  await expect(block).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  await expect(block.getByTestId("code-block-language")).toHaveText("ts")
  await expect(block.getByTestId("code-block-code")).toContainText(
    "export function greet(name: string): string {",
  )
  await expect(block.getByTestId("code-block-code")).toContainText("return `hello ${name}`")
  const wrap = block.getByTestId("code-block-wrap")
  await expect(wrap).toBeVisible()
  await expect(wrap).toHaveAttribute("aria-pressed", "false")
  await expect(wrap).toHaveAttribute("aria-label", "Toggle line wrapping")
  const copy = block.getByTestId("code-block-copy")
  await expect(copy).toBeVisible()
  await expect(copy).toHaveAttribute("aria-label", "Copy code")

  await expect(assistant.getByTestId("mermaid").locator("svg").first()).toBeVisible()

  expect(external).toEqual([])
})
