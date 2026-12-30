import { expect, test, type Page } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

interface CompactionRecord {
  count: number
  failures: number
  lastReason: "auto" | "manual" | null
}

async function compactionRecord(page: Page, sessionID: string): Promise<CompactionRecord> {
  const response = await page.request.get(`/api/__fake/compactions/${sessionID}`)
  expect(response.ok()).toBe(true)
  return (await response.json()) as CompactionRecord
}

async function send(page: Page, text: string): Promise<void> {
  const assistants = page.getByTestId("chat-transcript").getByTestId("message-assistant")
  const before = await assistants.count()
  await page.getByTestId("composer").locator("input, textarea").fill(text)
  await page.getByTestId("send").press("Enter")
  await expect(
    page.getByTestId("chat-transcript").getByText(text, { exact: true }),
  ).toBeVisible()
  // The optimistic user bubble above proves nothing about the turn: it
  // renders before the prompt POST returns, while `chat-status` still
  // reads the pre-send "Ready". Sending the next prompt inside that
  // window queues it (or trips the soft-cap guard's streaming reason),
  // so no compaction ever happens and the notice assertion times out —
  // the attempt-1 CI flake under cold, parallel load. Settle on this
  // turn rather than any turn: wait for a NEW assistant message (the
  // count grows by one only when this turn starts streaming, so a
  // repeat send cannot pass on the previous turn's text) carrying the
  // fake's final streamed sentence. Callers' explicit Ready assertion
  // then reads this turn's settled status.
  await expect(assistants).toHaveCount(before + 1)
  await expect(
    assistants.last().getByText("finishes with a completed message."),
  ).toBeVisible()
}

/**
 * The E2E BFF runs with CHAT_CONTEXT_SOFT_CAP=500 and the fake reports 1 000
 * tokens per finished turn, so the second prompt crosses the cap.
 */
test("crossing the soft cap compacts once and says so", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  await send(page, "hello before the cap")
  await expect(page.getByTestId("chat-status")).toHaveText("Ready")
  expect((await compactionRecord(page, sessionID)).count).toBe(0)

  await send(page, "hello after the cap")
  // Scoped to this chat's transcript (the 718cd9a shared-fake lesson):
  // a page-wide text search can strict-mode against other surfaces.
  await expect(
    page
      .getByTestId("chat-transcript")
      .getByText("Context was compacted before sending your message."),
  ).toBeVisible()

  const record = await compactionRecord(page, sessionID)
  expect(record).toMatchObject({ count: 1, failures: 0, lastReason: "auto" })
  expect(external).toEqual([])
})
