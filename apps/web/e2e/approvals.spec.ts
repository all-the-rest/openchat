import { expect, test } from "./native-fixture"
import { guardExternalRequests, login, startChat } from "./helpers"

const BFF = "http://localhost:8787"

test.describe.serial("approvals queue, personalization and pause (#73)", () => {
  test("a seeded request appears in the queue and denying it clears the row", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    const sessionID = await startChat(page)

    const asked = await page.request.post(`${BFF}/api/__fake/permission`, {
      data: { sessionID, tool: "bash", action: "E2E queue probe run" },
    })
    expect(asked.ok()).toBeTruthy()

    // Remount so the sidebar badge's first poll sees the seeded request.
    await page.reload()
    // The painted badge is a11y-hidden; its count is part of the link name.
    // Parallel specs also seed the shared queue. Require a positive count
    // here and check our specific request and its removal below.
    const approvals = page.getByRole("link", {
      name: /^Approvals [1-9]\d* requests? waiting for approval$/,
    })
    await expect(approvals).toBeVisible()
    await expect(
      page.getByRole("status").filter({ hasText: /^[1-9]\d* requests? waiting for approval$/ }),
    ).toBeVisible()

    await approvals.click()
    await expect(page).toHaveURL(/\/approvals$/)
    const row = page.getByTestId("approval-request").filter({ hasText: "E2E queue probe run" })
    await expect(row).toBeVisible()
    await expect(row).toContainText("bash requests:")
    // Native approval cards use an in-app link action (no DOM href).
    await expect(row.getByRole("link", { name: /Open chat/ })).toBeVisible()

    await row.getByTestId("approval-deny").click()
    await expect(row).toHaveCount(0)

    expect(external).toEqual([])
  })

  test("instructions save persists across a settings reload and a rule can be created", async ({
    page,
  }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    await page.getByTestId("app-settings").click()
    await expect(page).toHaveURL(/\/settings$/)
    // Personalization moved to the Agents sub-view (#78). Native nav links
    // share the `settings-nav-link` test id; the segment is only the Rune
    // key, so target the Agents href (completion.spec precedent).
    await page.locator('[data-testid="settings-nav-link"][href="/settings/agents"]').click()
    await expect(page).toHaveURL(/\/settings\/agents$/)

    const text = page.getByTestId("instructions-text").locator("input, textarea")
    await expect(text).toBeVisible()
    await text.fill("E2E standing preference: show file paths.")
    // Rune scrolls the canvas, not the DOM mirror. Activate below-fold controls by keyboard.
    await page.getByTestId("instructions-save").press("Enter")
    await expect(page.getByText("Saved.")).toBeVisible()

    await page.reload()
    await expect(page.getByTestId("instructions-text").locator("input, textarea")).toHaveValue(
      "E2E standing preference: show file paths.",
    )

    await page.getByTestId("rule-tool").locator("input, textarea").fill("e2e_probe_tool")
    await page.getByTestId("rule-resource").locator("input, textarea").fill("e2e-probe.txt")
    await page.getByTestId("rule-save").press("Enter")
    const row = page.getByTestId("rule-row").filter({ hasText: "e2e_probe_tool" })
    await expect(row).toBeVisible()
    await expect(row).toContainText("Ask first (ask)")

    expect(external).toEqual([])
  })

  // Residual: the native chat header has no chat-menu/pause/resume controls or
  // chat-paused-badge yet, so this pause interaction cannot run natively.
  test.skip("pausing a chat shows the badge and resuming clears it", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.goto("/")
    await login(page)
    const sessionID = await startChat(page)

    // A schedule on this chat stays active while the chat is paused: pause
    // touches only the chat's own run, never automation schedules.
    await page.getByTestId("nav-tasks").click()
    const form = page.getByTestId("tasks-create-form")
    await form.getByTestId("tasks-create-session").click()
    await page.getByRole("menuitem", { name: sessionID }).click()
    await form.getByTestId("tasks-create-prompt").locator("input, textarea").fill("Approval pause probe")
    await form.getByTestId("tasks-create-submit").click()
    await expect(page.getByTestId("tasks-create-notice")).toHaveText("Schedule created.")
    const schedule = page.locator('[data-testid="tasks-schedule"]', {
      hasText: "Approval pause probe",
    })
    await expect(schedule.getByTestId("tasks-schedule-status")).toHaveText("Active")
    await schedule.getByTestId("tasks-schedule-session").click()
    await expect(page).toHaveURL(new RegExp(`/c/${sessionID}$`))

    await page.getByTestId("chat-menu").click()
    await page.getByTestId("chat-pause").click()
    const confirm = page.getByTestId("chat-pause-confirm")
    await expect(confirm).toContainText("Subagent chats it delegated and scheduled tasks keep running")
    await page.getByTestId("chat-pause-confirm-button").click()

    await expect(page.getByTestId("chat-paused-badge")).toBeVisible()
    await expect(page.getByTestId("chat-paused-badge")).toHaveText("Paused")

    await page.getByTestId("nav-tasks").click()
    await expect(
      page
        .locator('[data-testid="tasks-schedule"]', { hasText: "Approval pause probe" })
        .getByTestId("tasks-schedule-status"),
    ).toHaveText("Active")
    await page
      .locator('[data-testid="tasks-schedule"]', { hasText: "Approval pause probe" })
      .getByTestId("tasks-schedule-session")
      .click()
    await expect(page).toHaveURL(new RegExp(`/c/${sessionID}$`))

    await page.getByTestId("chat-menu").click()
    await page.getByTestId("chat-resume").click()
    await expect(page.getByTestId("chat-paused-badge")).toHaveCount(0)

    expect(external).toEqual([])
  })

  test("the queue page has no horizontal overflow at 390px", async ({ page }) => {
    const external = guardExternalRequests(page)
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/")
    await login(page)
    // The sidebar (and its new-chat button) is behind the drawer trigger at
    // this width, so create and seed through the BFF instead of the UI.
    const created = await page.request.post(`${BFF}/api/sessions`, { data: {} })
    expect(created.ok()).toBeTruthy()
    const sessionID = ((await created.json()) as { id: string }).id
    const longAction = "x".repeat(240)
    const asked = await page.request.post(`${BFF}/api/__fake/permission`, {
      data: { sessionID, tool: "bash", action: longAction },
    })
    expect(asked.ok()).toBeTruthy()

    await page.goto("/approvals")
    await expect(page).toHaveURL(/\/approvals$/)
    // Scope to this test's own seed: the queue aggregates across all
    // sessions on the shared fake BFF, so parallel specs (e.g. activity)
    // can leave other pending rows on the page.
    const row = page.getByTestId("approval-request").filter({ hasText: longAction })
    await expect(row).toBeVisible()
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth,
    )
    expect(overflow).toBeLessThanOrEqual(0)

    expect(external).toEqual([])
  })
})
