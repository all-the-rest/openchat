import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, startChat } from "./helpers"

/**
 * Offline task lifecycle against the fake backend. Each run owns a fresh chat,
 * so its schedule cannot collide with the other parallel workers' rows even
 * though they share one BFF process.
 */
test("create, pause, reload and delete a schedule", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  await page.getByTestId("nav-tasks").click()
  await expect(page).toHaveURL(/\/tasks$/)
  await expect(page.getByRole("heading", { level: 1, name: "Tasks" })).toBeVisible()
  await expect(page.getByRole("note")).toContainText(
    "Scheduled tasks run on the server even when the browser is closed.",
  )

  const form = page.getByTestId("tasks-create-form")
  await form.getByTestId("tasks-create-session").selectOption(sessionID)
  await form.getByTestId("tasks-create-prompt").fill("Summarise the notes")
  await form.getByTestId("tasks-create-submit").click()
  await expect(page.getByTestId("tasks-create-notice")).toHaveText("Schedule created.")

  const row = page.locator('[data-testid="tasks-schedule"]', { hasText: "Summarise the notes" })
  await expect(row).toBeVisible()
  await expect(row.getByTestId("tasks-schedule-status")).toHaveText("Active")
  await expect(row.getByTestId("tasks-schedule-session")).toHaveAttribute("href", `/c/${sessionID}`)

  await row.getByTestId("tasks-pause").click()
  await expect(row.getByTestId("tasks-schedule-status")).toHaveText("Paused")

  // A reload re-reads the BFF store; the pause is not a client-only state.
  await page.reload()
  const reloaded = page.locator('[data-testid="tasks-schedule"]', { hasText: "Summarise the notes" })
  await expect(reloaded.getByTestId("tasks-schedule-status")).toHaveText("Paused")

  await reloaded.getByTestId("tasks-delete").click()
  await reloaded.getByTestId("tasks-delete-confirm").click()
  await expect(page.locator('[data-testid="tasks-schedule"]', { hasText: "Summarise the notes" })).toHaveCount(0)

  expect(external).toEqual([])
})

test("expands the seeded run history and follows a run link", async ({ page }) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  const sessionID = await startChat(page)

  await page.getByTestId("nav-tasks").click()
  const form = page.getByTestId("tasks-create-form")
  await form.getByTestId("tasks-create-session").selectOption(sessionID)
  await form.getByTestId("tasks-create-prompt").fill("Run history check")
  await form.getByTestId("tasks-create-submit").click()
  await expect(page.getByTestId("tasks-create-notice")).toHaveText("Schedule created.")

  const row = page.locator('[data-testid="tasks-schedule"]', { hasText: "Run history check" })
  await expect(row).toBeVisible()

  // The fake backend seeds a deterministic history: newest run first.
  const toggle = row.getByTestId("tasks-runs-toggle")
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")

  const runs = row.getByTestId("tasks-runs-list")
  await expect(runs).toBeVisible()
  const items = runs.getByTestId("tasks-run")
  await expect(items).toHaveCount(3)
  await expect(items.first().getByTestId("tasks-run-outcome")).toHaveText("Completed")
  await expect(items.first().getByTestId("tasks-run-output")).toContainText("Summary ready.")
  await expect(items.nth(1).getByTestId("tasks-run-outcome")).toHaveText("Failed")
  await expect(items.nth(1).getByTestId("tasks-run-error-preview")).toContainText("did not answer")

  // The newest run links into its session message.
  const link = items.first().getByTestId("tasks-run-session")
  const href = await link.getAttribute("href")
  expect(href).toMatch(new RegExp(`^/c/${sessionID}/msg_sch_\\d+_run_3$`))
  await link.click()
  await expect(page).toHaveURL(new RegExp(`/c/${sessionID}/msg_sch_\\d+_run_3$`))

  expect(external).toEqual([])
})

test.describe("browser-local scheduling timestamps", () => {
  test.use({ timezoneId: "Europe/Vienna" })
  test("sends winter one-shot and summer recurring end as explicit instants", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    const sessionID = await startChat(page)
    await page.getByTestId("nav-tasks").click()
    const form = page.getByTestId("tasks-create-form")
    await form.getByTestId("tasks-create-session").selectOption(sessionID)
    const year = new Date().getUTCFullYear() + 1
    const isSchedulePost = (request: import("@playwright/test").Request) =>
      request.method() === "POST" && new URL(request.url()).pathname === `/api/sessions/${encodeURIComponent(sessionID)}/schedules`
    await form.getByTestId("tasks-create-prompt").fill("Winter reminder fixture")
    await form.getByTestId("tasks-create-mode-at").click()
    await form.getByTestId("tasks-create-datetime").fill(`${year}-01-05T19:00`)
    const winterRequest = page.waitForRequest(isSchedulePost)
    const winterResponse = page.waitForResponse(response => isSchedulePost(response.request()))
    await form.getByTestId("tasks-create-submit").click()
    expect((await winterRequest).postDataJSON()).toMatchObject({ ends: { at: `${year}-01-05T18:00:00.000Z` } })
    expect((await winterResponse).ok()).toBe(true)
    await expect(page.getByTestId("tasks-create-notice")).toContainText("Schedule created")
    await form.getByTestId("tasks-create-prompt").fill("Summer recurring fixture")
    await form.getByTestId("tasks-create-mode-cron").click()
    await form.getByTestId("tasks-create-timezone").fill("Europe/Vienna")
    await form.getByTestId("tasks-create-enddate").fill(`${year}-07-05T19:00`)
    const summerRequest = page.waitForRequest(isSchedulePost)
    const summerResponse = page.waitForResponse(response => isSchedulePost(response.request()))
    await form.getByTestId("tasks-create-submit").click()
    expect((await summerRequest).postDataJSON()).toMatchObject({ timezone: "Europe/Vienna", endDate: `${year}-07-05T17:00:00.000Z` })
    expect((await summerResponse).ok()).toBe(true)
    await expect(page.getByTestId("tasks-create-notice")).toContainText("Schedule created")
    expect(external).toEqual([])
  })
})
