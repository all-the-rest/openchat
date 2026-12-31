import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

test("large fake history opens the latest bounded page and fetches older turns on demand", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto("/")
  await login(page)
  const id = await startChat(page)
  // Preserve the actual large-history regression from the Rune baseline.
  for (let i = 0; i < 32; i++) {
    const seeded = await page.request.post("/api/__fake/transcript", { data: { sessionID: id, count: 500 } })
    expect(seeded.ok()).toBe(true)
  }
  const route = `/api/sessions/${id}/messages`
  const full = await page.request.get(route)
  expect(full.ok()).toBe(true)
  expect((await full.body()).byteLength).toBeGreaterThan(4 * 1024 * 1024)
  expect(await full.json()).toHaveLength(16_000)
  const reads: string[] = []
  page.on("request", req => { reads.push(new URL(req.url()).pathname) })
  const first = page.waitForResponse(response => new URL(response.url()).pathname === `${route}/page` && !new URL(response.url()).searchParams.has("before"))
  await page.reload()
  const response = await first
  expect(response.ok()).toBe(true)
  const paged = await response.json() as { messages: unknown[]; nextBefore: string }
  expect(paged.messages).toHaveLength(40)
  expect(paged.nextBefore).toBeTruthy()
  await expect(page.getByTestId("composer")).toBeVisible()
  const transcript = page.getByTestId("transcript")
  await expect(transcript.getByText("Fixture answer 250", { exact: true })).toBeVisible()
  const old = page.waitForResponse(r => new URL(r.url()).pathname === `${route}/page` && new URL(r.url()).searchParams.get("before") === paged.nextBefore)
  await transcript.evaluate(element => { element.scrollTop = 0 })
  await page.getByTestId("chat-history-older").click()
  expect((await old).ok()).toBe(true)
  await expect(page.getByTestId("chat-history-older")).toBeEnabled()
  await expect(page.getByTestId("composer")).toBeVisible()
  expect(reads).not.toContain(route)
  expect(external).toEqual([])
})
