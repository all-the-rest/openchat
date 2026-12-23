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

test("the header meter stays neutral while no usage is reported", async ({ page, request }) => {
  const external = guardExternalRequests(page)
  // The wasm bundle is a gitignored build artifact: skip instead of failing on
  // a fresh checkout (same guard as rune.spec.ts).
  const bundle = await request.get("/rune/app.js")
  const isBundle = bundle.ok() && (bundle.headers()["content-type"] ?? "").includes("javascript")
  test.skip(!isBundle, "Rune bundle not built (apps/web-rune/build-web.sh)")

  // The meter is a Rune island (#165): CI has no GPU, so ask for the CPU
  // rasterizer before the session page mounts it.
  await page.addInitScript(() => {
    ;(globalThis as { RUNE_CPU_FIRST?: string }).RUNE_CPU_FIRST = "only"
  })
  await page.goto("/")
  await login(page)
  await startChat(page)

  // The canvas carries the island name too; the seat is the host element.
  const meter = page.locator(
    '[data-testid="rune-surface"][data-rune-island="openchat-context-meter"]',
  )
  await expect(meter).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  // The canvas fills its host: without a pinned seat it claims 300x150 and
  // stretches the 52px header. This is the layout guard the reviewer asked for.
  await expect(meter).toHaveCSS("height", "20px")
  // No fake turn reports usage, so the honest state is the indeterminate
  // meter: never an invented number, and its explanation reaches assistive
  // tech as the name (React's aria-label). The hint description and the
  // formatted known state are pinned by the Rust tests.
  const bar = meter.getByRole("progressbar", { name: "Context usage unknown" })
  await expect(bar).toBeVisible()
  await expect(bar).not.toHaveAttribute("aria-valuenow")
  expect(external).toEqual([])
})
