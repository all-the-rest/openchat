import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

const BFF = "http://localhost:8787"

/**
 * Activity + Scheduled parity (#72) against the fake backend: seeded jobs in
 * every supplied state, a waiting-for-approval cross-reference from the #73
 * queue, stop-task leaving the schedule untouched, and a recurring schedule
 * created with timezone/end summary feedback.
 */
test.describe.serial("activity and scheduled (#72)", () => {
  test("groups seeded jobs, links approvals, stops only the task", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    const sessionID = await startChat(page)

    const scheduleCreated = await page.request.post(
      `${BFF}/api/sessions/${sessionID}/schedules`,
      {
        data: {
          prompt: "Activity probe check",
          every: "1 hour",
          timezone: "+02:00",
        },
      },
    )
    expect(scheduleCreated.ok()).toBeTruthy()

    for (const job of [
      {
        id: "job_e2e_wait",
        sessionID,
        childSessionID: sessionID,
        kind: "subagent",
        status: "running",
        started: 1_000,
        title: "Seeded review task",
      },
      {
        id: "job_e2e_done",
        sessionID,
        childSessionID: sessionID,
        kind: "subagent",
        status: "completed",
        started: 2_000,
        finished: 3_000,
        title: "Seeded finished task",
      },
      {
        id: "job_e2e_err",
        sessionID,
        kind: "shell",
        status: "error",
        started: 4_000,
        finished: 5_000,
        title: "Seeded failing shell",
      },
    ]) {
      const seeded = await page.request.post(`${BFF}/api/__fake/job`, { data: job })
      expect(seeded.ok()).toBeTruthy()
    }
    const asked = await page.request.post(`${BFF}/api/__fake/permission`, {
      data: { sessionID, tool: "shell", action: "Seeded waiting probe" },
    })
    expect(asked.ok()).toBeTruthy()

    await page.getByTestId("nav-tasks").click()
    await expect(page).toHaveURL(/\/tasks$/)

    const scheduleRow = page.locator('[data-testid="tasks-schedule"]', {
      hasText: "Activity probe check",
    })
    // The native board loads in stages (sessions+jobs, then one schedules
    // read per session); under parallel-worker load that legitimately runs
    // past the 20s expect default while still inside the 30s fetch bounds.
    await expect(scheduleRow.getByTestId("tasks-schedule-status")).toHaveText("Active", {
      timeout: 60_000,
    })
    await expect(scheduleRow.getByTestId("tasks-schedule-timezone")).toContainText("+02:00")

    await expect(page.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: /waiting/ })).toBeVisible()
    await expect(page.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: /done/ })).toBeVisible()
    await expect(page.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: /failed/ })).toBeVisible()

    const waitingRow = page
      .getByTestId("tasks-activity-group-waiting")
      .locator('[data-testid="tasks-job"]', { hasText: "Seeded review task" })
    // The activity rows sit below the schedule form. Playwright cannot scroll
    // Rune's canvas via the accessibility mirror, so use keyboard activation.
    await waitingRow.getByTestId("tasks-activity-toggle").press("Enter")
    // Native activity actions navigate in-app (no DOM href).
    await expect(waitingRow.getByTestId("tasks-activity-approvals")).toBeVisible()

    await waitingRow.getByTestId("tasks-activity-stop").press("Enter")
    await expect(waitingRow.getByTestId("tasks-activity-stop-note")).toContainText(
      "does not pause or delete any schedule",
    )
    await waitingRow.getByTestId("tasks-activity-stop-confirm").press("Enter")
    await expect(page.getByTestId("tasks-activity-notice")).toContainText(/Stopped:/)

    // Stop-task interrupted the task session only; the schedule stays Active.
    await expect(scheduleRow.getByTestId("tasks-schedule-status")).toHaveText("Active")

    const doneRow = page
      .getByTestId("tasks-activity-group-done")
      .locator('[data-testid="tasks-job"]', { hasText: "Seeded finished task" })
    await doneRow.getByTestId("tasks-activity-toggle").press("Enter")
    await expect(doneRow.getByTestId("tasks-activity-unverified")).toContainText(
      "No result is attached",
    )

    expect(external).toEqual([])
  })

  test("creates a recurring schedule from the form with a saved summary", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await startChat(page)

    await page.getByTestId("nav-tasks").press("Enter")
    const form = page.getByTestId("tasks-create-form")
    // The destination is a Rune combobox that defaults to the first session;
    // this test pins the recurring-mode summary, not a specific destination.
    await form.getByTestId("tasks-create-prompt").locator("input, textarea").fill("Form recurring check")
    await form.getByTestId("tasks-create-mode-every").press("Enter")
    await form.getByTestId("tasks-create-timezone").locator("input, textarea").fill("+05:30")
    await form.getByTestId("tasks-create-submit").press("Enter")

    await expect(page.getByTestId("tasks-create-notice")).toContainText("Schedule created.")
    await expect(page.getByTestId("tasks-create-notice")).toContainText("Timezone +05:30")
    const row = page.locator('[data-testid="tasks-schedule"]', {
      hasText: "Form recurring check",
    })
    await expect(row.getByTestId("tasks-schedule-timezone")).toContainText("+05:30")

    expect(external).toEqual([])
  })

  test("390px viewport has no horizontal overflow on /tasks", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    const sessionID = await startChat(page)

    const longTitle = "A very long seeded task title that must wrap inside the row"
    const seeded = await page.request.post(`${BFF}/api/__fake/job`, {
      data: {
        id: "job_e2e_narrow",
        sessionID,
        childSessionID: sessionID,
        kind: "subagent",
        status: "running",
        started: 1_000,
        title: longTitle,
      },
    })
    expect(seeded.ok()).toBeTruthy()
    const scheduleCreated = await page.request.post(
      `${BFF}/api/sessions/${sessionID}/schedules`,
      { data: { prompt: longTitle, ends: { after: "30 minutes" } } },
    )
    expect(scheduleCreated.ok()).toBeTruthy()

    await page.setViewportSize({ width: 390, height: 844 })
    // The sidebar nav is not rendered at this width; go straight to /tasks.
    await page.goto("/tasks")
    await expect(page.locator(":is(h1,h2,h3,h4,h5,h6)", { hasText: "Activity" })).toBeVisible()
    await expect(page.getByText(longTitle).first()).toBeVisible()

    const overflow = await page.evaluate(() => {
      const sections = [
        document.querySelector('[data-testid="tasks-schedules"]'),
        document.querySelector('[data-testid="tasks-activity-section"]'),
      ]
      return sections.map((section) =>
        section ? section.scrollWidth - section.clientWidth : 0,
      )
    })
    expect(Math.max(...overflow)).toBeLessThanOrEqual(1)

    expect(external).toEqual([])
  })
})
