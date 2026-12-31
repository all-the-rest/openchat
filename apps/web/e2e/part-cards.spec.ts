import { expect, test, type Page, type Locator } from "@playwright/test"
import { installPartCardsSseHook, releasePartCardsCompletion } from "./part-cards-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

async function openChat(page: Page): Promise<void> {
  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)
}

async function send(page: Page, text: string): Promise<Locator> {
  await page.getByTestId("composer").fill(text)
  await page.getByTestId("send").press("Enter")
  return page.getByTestId("message-assistant").last()
}

function reasoning(assistant: Locator): Locator {
  return assistant.getByRole("button", { name: /^Reasoning/ })
}

async function revealReasoning(assistant: Locator): Promise<Locator> {
  const button = reasoning(assistant)
  await expect(button).toHaveAttribute("aria-expanded", "false")
  await button.press("Enter")
  await expect(button).toHaveAttribute("aria-expanded", "true")
  // The actual React disclosure is controlled by its accessible button;
  // don't inspect hidden text alone.
  const panel = await button.getAttribute("aria-controls")
  expect(panel).not.toBeNull()
  const details = assistant.locator(`[id="${panel}"]`)
  await expect(details).toBeVisible()
  return details
}

test("the error scenario renders the provider failure in an alert", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openChat(page)
  const assistant = await send(page, "error: boom")
  const error = assistant.getByTestId("error-card")
  await expect(error).toBeVisible({ timeout: 60_000 })
  await expect(error).toHaveAttribute("role", "alert")
  await expect(error).toContainText("The provider failed before it could answer.")
  await expect(page.getByTestId("stop")).toBeHidden()
  await expect(error).toHaveCount(1)

  await page.reload()
  await expect(error).toHaveCount(1, { timeout: 60_000 })
  await expect(error).toHaveAttribute("role", "alert")
  await expect(error).toContainText("The provider failed before it could answer.")
  expect(external).toEqual([])
})

test("an overflowing error message remains readable in the transcript", async ({ page }) => {
  await installPartCardsSseHook(page, "long-error")
  const external = guardExternalRequests(page)
  await openChat(page)
  const assistant = await send(page, "error: long")
  const error = assistant.getByTestId("error-card")
  await expect(error).toContainText("Line 79: the provider failed before it could answer.", {
    timeout: 60_000,
  })
  await expect(error).toBeVisible()
  expect(external).toEqual([])
})

test("long reasoning text can be revealed and scrolled alongside the settled answer", async ({ page }) => {
  await installPartCardsSseHook(page, "long-reasoning")
  const external = guardExternalRequests(page)
  await openChat(page)
  const assistant = await send(page, "reasoning: long")
  await expect(assistant).toContainText("Reasoning finished. Here is the answer.", {
    timeout: 60_000,
  })
  const details = await revealReasoning(assistant)
  await expect(details).toContainText("Reasoning line 79:")
  const scroll = details.locator("div").first()
  await expect.poll(() => scroll.evaluate(node => node.scrollHeight - node.clientHeight)).toBeGreaterThan(0)
  expect(external).toEqual([])
})

test("reasoning text streams visibly and settles into a collapsible transcript card", async ({ page }) => {
  await installPartCardsSseHook(page, "hold-completion")
  const external = guardExternalRequests(page)
  await openChat(page)
  const assistant = await send(page, "reasoning: hello")
  try {
    await expect(reasoning(assistant)).toHaveAttribute("aria-expanded", "true", { timeout: 60_000 })
    await expect(assistant.getByText("The user wants a deterministic answer.", { exact: false })).toBeVisible()
  } finally {
    await releasePartCardsCompletion(page)
  }

  await expect(assistant).toContainText("Reasoning finished. Here is the answer.", { timeout: 60_000 })
  const details = await revealReasoning(assistant)
  await expect(details).toContainText("The user wants a deterministic answer.")
  expect(external).toEqual([])
})

test("two reasoning turns each render their own transcript card", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openChat(page)
  for (const prompt of ["reasoning: first", "reasoning: second"]) {
    const assistant = await send(page, prompt)
    await expect(assistant).toContainText("Reasoning finished. Here is the answer.", {
      timeout: 60_000,
    })
    await expect(reasoning(assistant)).toHaveAttribute("aria-expanded", "false")
  }

  const assistants = page.getByTestId("message-assistant")
  await expect(assistants).toHaveCount(2)
  for (const assistant of await assistants.all()) {
    const details = await revealReasoning(assistant)
    await expect(details).toContainText("The user wants a deterministic answer.")
    await expect(assistant).toContainText("Reasoning finished. Here is the answer.")
  }
  expect(external).toEqual([])
})

test("tool names and disclosed input/output/error remain readable", async ({ page }) => {
  const external = guardExternalRequests(page)
  await openChat(page)
  const assistant = await send(page, "tools: run two tools")
  await expect(assistant).toContainText("Running two scripted tools: one succeeds, one fails.", {
    timeout: 60_000,
  })
  const cards = assistant.getByTestId("tool-card")
  await expect(cards).toHaveCount(2)
  const shell = cards.filter({ hasText: "bash" })
  const read = cards.filter({ hasText: "read" })
  await expect(shell).toBeVisible()
  await expect(read).toBeVisible()
  await shell.getByRole("button", { name: "Input", exact: true }).press("Enter")
  await expect(shell.getByText('{"command":"pnpm test"}', { exact: true })).toBeVisible()
  await shell.getByRole("button", { name: "Output", exact: true }).press("Enter")
  await expect(shell.getByText("tests passed", { exact: true })).toBeVisible()
  await read.getByRole("button", { name: "Input", exact: true }).press("Enter")
  await expect(read.getByText('{"path":"missing.txt"}', { exact: true })).toBeVisible()
  await expect(read.getByText("File not found: missing.txt", { exact: true })).toBeVisible()
  expect(external).toEqual([])
})
