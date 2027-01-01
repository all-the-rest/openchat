import { expect, test, type Page } from "@playwright/test"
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
  const assistants = page.getByTestId("transcript").getByTestId("message-assistant")
  const before = await assistants.count()
  await page.getByTestId("composer").fill(text)
  await page.getByTestId("send").click()
  await expect(
    page.getByTestId("transcript").getByText(text, { exact: true }),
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
      .getByTestId("transcript")
      .getByText("Context was compacted before sending your message."),
  ).toBeVisible()

  const record = await compactionRecord(page, sessionID)
  expect(record).toMatchObject({ count: 1, failures: 0, lastReason: "auto" })
  expect(external).toEqual([])
})

test("Compact now compacts and renders the collapsed section", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  await page.getByTestId("chat-menu").click()
  await page.getByTestId("compact-now").click()

  const transcript = page.getByTestId("transcript")
  const ended = transcript.getByTestId("compaction-ended")
  await expect(ended).toBeVisible()
  await expect(ended).toContainText("Compaction finished")
  await expect(transcript.getByTestId("compaction-summary")).toContainText(
    "Earlier conversation summarised by the fake backend.",
  )
  expect((await compactionRecord(page, sessionID)).lastReason).toBe("manual")
  expect(external).toEqual([])
})

test("a failed compaction shows its reason and retries", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  const failure = await page.request.post("/api/__fake/compaction-failure", {
    data: { sessionID, times: 1 },
  })
  expect(failure.ok()).toBe(true)

  await page.getByTestId("chat-menu").click()
  await page.getByTestId("compact-now").click()

  const transcript = page.getByTestId("transcript")
  await expect(transcript.getByTestId("compaction-failed")).toBeVisible()
  await expect(transcript.getByTestId("compaction-reason")).toContainText(
    "The fake summariser failed.",
  )

  await transcript.getByTestId("compaction-retry").click()
  await expect(transcript.getByTestId("compaction-ended")).toBeVisible()
  await expect(transcript.getByTestId("compaction-failed")).toHaveCount(0)
  expect(await compactionRecord(page, sessionID)).toMatchObject({ count: 2, failures: 1 })
  expect(external).toEqual([])
})

for (const viewport of [{ width: 1440, height: 900 }, { width: 390, height: 844 }]) {
  test(`the header meter stays neutral while no usage is reported at ${viewport.width}px`, async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.setViewportSize(viewport)
    await page.goto("/")
    await login(page)
    await startChat(page)
    await expect(page.getByTestId("chat-status")).toHaveText("Ready")

    // Secondary header controls are behind an accessible disclosure on
    // narrow screens. Reveal them as a user would, without forcing a click.
    if (viewport.width < 640) {
      const more = page.getByTestId("chat-header-more")
      await expect(more).toHaveAttribute("aria-expanded", "false")
      await more.click()
      await expect(more).toHaveAttribute("aria-expanded", "true")
      await expect(page.getByTestId("chat-header-actions-panel")).toBeVisible()
    }

    // React presents unknown usage as a labelled dash, rather than inventing
    // a zero-percent number or a determinate progress value.
    const meter = page.getByTestId("context-fill-unknown")
    await expect(meter).toBeVisible()
    await expect(meter).toHaveText("–")
    await expect(meter).toHaveAttribute("aria-label", "Context usage unknown")
    await expect(meter).toHaveAttribute("title", "Context usage unknown")
    await expect(meter).not.toHaveAttribute("aria-valuenow")
    await expect(page.getByTestId("context-fill")).toHaveCount(0)
    expect(external).toEqual([])
  })
}
