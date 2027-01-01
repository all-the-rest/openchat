import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Long-transcript windowing (#92) against the deterministic fake fixture:
 * 500 rich messages must mount only the visible slice plus buffer, keep the
 * deep-link, jump-to-latest, scroll-up and mobile-overflow behaviours intact.
 */
test("long transcript mounts only the visible slice and preserves navigation", async ({ page }) => {
  test.setTimeout(120_000)
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)
  await page.setViewportSize({ width: 390, height: 844 })

  const seeded = await page.request.post("/api/__fake/transcript", {
    data: { sessionID, count: 500 },
  })
  expect(seeded.ok()).toBe(true)
  expect(((await seeded.json()) as { count: number }).count).toBe(500)

  const listed = await page.request.get(`/api/sessions/${sessionID}/messages`)
  expect(listed.ok()).toBe(true)
  const body = (await listed.json()) as Array<{ id: string }>
  expect(body).toHaveLength(500)
  const firstMessageID = body[0]?.id ?? ""
  expect(firstMessageID).toBeTruthy()

  // Leave the previous chat document before capturing a fresh navigation response.
  await page.goto("about:blank")
  const initialPage = page.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/sessions/${sessionID}/messages/page` && !new URL(r.url()).searchParams.has("before"))
  await page.goto(`/c/${sessionID}`)
  const initial = await initialPage
  expect(initial.ok()).toBe(true)
  const firstPage = await initial.json() as { messages: Array<{ id: string }> }
  expect(firstPage.messages).toHaveLength(40)
  const loadedIDs = new Set(firstPage.messages.map(message => message.id))
  const transcript = page.getByTestId("transcript")
  await expect(transcript.getByText("Fixture answer 250", { exact: true })).toBeVisible()
  const rendered = () =>
    transcript.locator('[data-testid="message-user"], [data-testid="message-assistant"]').count()

  // A bounded 40-row server page fits entirely inside the virtual tail buffer.
  expect(await rendered()).toBeGreaterThan(0)
  expect(await rendered()).toBeLessThan(100)
  await expect(transcript.locator('[data-transcript-spacer="top"]')).toHaveCount(0)
  await expect(
    transcript.getByText("Fixture request 1: explain the deterministic rich response."),
  ).toHaveCount(0)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true)

  // Open earlier bounded server pages on demand, then the original virtual
  // window assertions still hold for the loaded 500-row transcript.
  const expectedCursors: string[] = []
  for (let index = 0; index < 20; index += 1) {
    await transcript.evaluate((element) => { element.scrollTop = 0 })
    const older = page.getByTestId("chat-history-older")
    if (await older.count() === 0) break
    await expect(older).toBeEnabled()
    const response = page.waitForResponse(r => r.request().method() === "GET" && new URL(r.url()).pathname === `/api/sessions/${sessionID}/messages/page` && new URL(r.url()).searchParams.has("before"))
    await older.click()
    const result = await response
    expect(result.ok()).toBe(true)
    expectedCursors.push(new URL(result.url()).searchParams.get("before") ?? "")
    const olderPage = await result.json() as { messages: Array<{ id: string }> }
    for (const message of olderPage.messages) loadedIDs.add(message.id)
    await expect.poll(async () => (await older.count()) === 0 || await older.isEnabled()).toBe(true)
  }
  await expect(page.getByTestId("chat-history-older")).toHaveCount(0)
  expect([...loadedIDs].sort()).toEqual(body.map(message => message.id).sort())
  await transcript.evaluate((element) => { element.scrollTop = 0 })
  await expect(
    transcript.getByText("Fixture request 1: explain the deterministic rich response."),
  ).toBeVisible()
  await expect(transcript.locator('[data-transcript-spacer="bottom"]')).toHaveCount(1)
  expect(await rendered()).toBeLessThan(100)

  // Jumping back to latest restores the tail and pins again.
  await page.getByTestId("jump-latest").click()
  await expect(transcript.getByText("Fixture answer 250", { exact: true })).toBeVisible()
  await expect(page.getByTestId("jump-latest")).toHaveCount(0)
  await expect(transcript.locator('[data-transcript-spacer="bottom"]')).toHaveCount(0)
  // Now all 500 rows are loaded: the tail must actually be virtualized.
  await expect(transcript.locator('[data-transcript-spacer="top"]')).toHaveCount(1)
  await expect(
    transcript.getByText("Fixture request 1: explain the deterministic rich response."),
  ).toHaveCount(0)
  expect(await rendered()).toBeGreaterThan(0)
  expect(await rendered()).toBeLessThan(100)

  // Middle scroll renders one bounded slice with spacers on both sides.
  await transcript.evaluate((element) => {
    element.scrollTop = element.scrollHeight / 2
  })
  await expect.poll(rendered).toBeLessThan(100)
  await expect(transcript.locator('[data-transcript-spacer="top"]')).toHaveCount(1)
  await expect(transcript.locator('[data-transcript-spacer="bottom"]')).toHaveCount(1)

  // A deep link to a message far above the tail reveals its slice, focuses it
  // and mounts a bounded window rather than the whole history.
  // Follow the same bounded pages as above. Under load the serial reads can
  // outlast one UI assertion; duplicate cursors must not count as progress.
  const cursors = new Set<string>()
  const history = page.waitForResponse(response => {
    const url = new URL(response.url())
    const before = url.searchParams.get("before")
    if (response.request().method() !== "GET" || url.pathname !== `/api/sessions/${sessionID}/messages/page` || !before) return false
    expect(response.ok()).toBe(true)
    expect(before).toBe(expectedCursors[cursors.size])
    expect(cursors.has(before)).toBe(false)
    cursors.add(before)
    return cursors.size === expectedCursors.length
  })
  const [oldest] = await Promise.all([history, page.goto(`/c/${sessionID}/${firstMessageID}`)])
  expect(await oldest.json()).toMatchObject({ nextBefore: null })
  await expect(
    transcript.getByText("Fixture request 1: explain the deterministic rich response."),
  ).toBeVisible()
  await expect(transcript.locator(`[id="message-${firstMessageID}"]`)).toBeFocused()
  await expect(transcript.locator('[data-highlighted="true"]')).toHaveCount(1)
  expect(await rendered()).toBeLessThan(100)
  expect(external).toEqual([])
})
