import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Long-transcript windowing (#92) against the deterministic fake fixture:
 * 500 rich messages must mount only the visible slice plus buffer, keep the
 * deep-link, jump-to-latest, scroll-up and mobile-overflow behaviours intact.
 */
// Residual: native chat_screen/view.rs renders the whole transcript without
// windowing, spacers, jump-latest or deep-link id/highlight attributes yet.
test.skip("long transcript mounts only the visible slice and preserves navigation", async ({
  page,
}) => {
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

  await page.goto(`/c/${sessionID}`)
  const transcript = page.getByTestId("chat-transcript")
  await expect(transcript.getByText("Fixture answer 250", { exact: true })).toBeVisible()
  const rendered = () =>
    transcript.locator('[data-testid="message-user"], [data-testid="message-assistant"]').count()

  // Only the tail slice is mounted; the rest is represented by a spacer.
  expect(await rendered()).toBeGreaterThan(0)
  expect(await rendered()).toBeLessThan(100)
  await expect(transcript.locator('[data-transcript-spacer="top"]')).toHaveCount(1)
  await expect(
    transcript.getByText("Fixture request 1: explain the deterministic rich response."),
  ).toHaveCount(0)
  expect(
    await page.evaluate(
      () => document.documentElement.scrollWidth <= document.documentElement.clientWidth,
    ),
  ).toBe(true)

  // Scrolling to the top mounts the first page and offers jump-to-latest.
  await transcript.evaluate((element) => {
    element.scrollTop = 0
  })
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

  // Middle scroll renders one bounded slice with spacers on both sides.
  await transcript.evaluate((element) => {
    element.scrollTop = element.scrollHeight / 2
  })
  await expect.poll(rendered).toBeLessThan(100)
  await expect(transcript.locator('[data-transcript-spacer="top"]')).toHaveCount(1)
  await expect(transcript.locator('[data-transcript-spacer="bottom"]')).toHaveCount(1)

  // A deep link to a message far above the tail reveals its slice, focuses it
  // and mounts a bounded window rather than the whole history.
  await page.goto(`/c/${sessionID}/${firstMessageID}`)
  await expect(
    transcript.getByText("Fixture request 1: explain the deterministic rich response."),
  ).toBeVisible()
  await expect(transcript.locator(`[id="message-${firstMessageID}"]`)).toBeFocused()
  await expect(transcript.locator('[data-highlighted="true"]')).toHaveCount(1)
  expect(await rendered()).toBeLessThan(100)
  expect(external).toEqual([])
})
