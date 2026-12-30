import { expect, test } from "./native-fixture"
import { installPartCardsSseHook } from "./part-cards-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

// The horizontal action strip can put Send outside its viewport; a pointer
// at its mirrored coordinates can activate the microphone instead.

// Native `chat_screen/view.rs` renders error, reasoning and tool parts as
// plain paragraphs inside `message-assistant` (slice 1). The fake backend
// produces all three scenarios deterministically, so this spec keeps their
// browser-level content coverage; part-card seats, disclosure panels,
// `aria-controls`, keyboard scrolling and stream announcements remain residual
// until native part cards land.
test("the error scenario renders the provider failure in the transcript", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").locator("input, textarea").fill("error: boom")
  await page.getByTestId("send").press("Enter")

  const alert = page.getByTestId("message-assistant").last()
  await expect(alert).toContainText("The provider failed before it could answer.", {
    timeout: 60_000,
  })

  expect(external).toEqual([])
})

test("an overflowing error message renders in the transcript", async ({ page }) => {
  await installPartCardsSseHook(page, "long-error")
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").locator("input, textarea").fill("error: long")
  await page.getByTestId("send").press("Enter")

  const alert = page.getByTestId("message-assistant").last()
  await expect(alert).toContainText("Line 79: the provider failed before it could answer.", {
    timeout: 60_000,
  })

  expect(external).toEqual([])
})

test("long reasoning text renders alongside the settled answer", async ({ page }) => {
  await installPartCardsSseHook(page, "long-reasoning")
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").locator("input, textarea").fill("reasoning: long")
  await page.getByTestId("send").press("Enter")

  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("Reasoning line 79:", { timeout: 60_000 })
  await expect(assistant).toContainText("Reasoning finished. Here is the answer.")

  expect(external).toEqual([])
})

test("reasoning text streams and settles into the transcript", async ({ page }) => {
  const external = guardExternalRequests(page)
  await installPartCardsSseHook(page, "hold-completion")

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  // Warm the wasm runtime before the held streaming turn.
  await page.getByTestId("composer").locator("input, textarea").fill("warm up")
  await page.getByTestId("send").press("Enter")
  await expect(page.getByTestId("message-assistant").last()).toContainText(
    "Hello from the deterministic fake backend.",
    { timeout: 60_000 },
  )

  await page.getByTestId("composer").locator("input, textarea").fill("reasoning: hello")
  await page.getByTestId("send").press("Enter")

  // The answer text proves the held reasoning stream settled.
  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("Reasoning finished. Here is the answer.", {
    timeout: 60_000,
  })
  await expect(assistant).toContainText("The user wants a deterministic answer.")

  expect(external).toEqual([])
})

test("two reasoning turns each render in their own transcript card", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  for (const prompt of ["reasoning: first", "reasoning: second"]) {
    await page.getByTestId("composer").locator("input, textarea").fill(prompt)
    await page.getByTestId("send").press("Enter")
    await expect(page.getByTestId("message-assistant").last()).toContainText(
      "Reasoning finished. Here is the answer.",
      { timeout: 60_000 },
    )
  }

  const assistants = page.getByTestId("message-assistant")
  await expect(assistants).toHaveCount(2)
  for (const assistant of await assistants.all()) {
    await expect(assistant).toContainText("The user wants a deterministic answer.")
    await expect(assistant).toContainText("Reasoning finished. Here is the answer.")
  }

  expect(external).toEqual([])
})

test("tool names, input, output and error render in the transcript", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)
  await startChat(page)

  await page.getByTestId("composer").locator("input, textarea").fill("tools: run two tools")
  await page.getByTestId("send").press("Enter")

  const assistant = page.getByTestId("message-assistant").last()
  await expect(assistant).toContainText("Running two scripted tools: one succeeds, one fails.", {
    timeout: 60_000,
  })
  await expect(assistant).toContainText("bash")
  await expect(assistant).toContainText('{"command":"pnpm test"}')
  await expect(assistant).toContainText("tests passed")
  await expect(assistant).toContainText("read")
  await expect(assistant).toContainText('{"path":"missing.txt"}')
  await expect(assistant).toContainText("File not found: missing.txt")

  expect(external).toEqual([])
})
