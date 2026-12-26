import { expect, test } from "@playwright/test"
import { guardExternalRequests, login, readyAttachmentChip, runeInit, startChat } from "./helpers"
import { E2E_PDF_BYTES, E2E_PDF_NAME } from "./upload-fixture"

const BFF = "http://localhost:8787"
const SUBAGENT_JOB_ID = "job_e2e_subagent_run"
const SUBAGENT_TITLE = "Check the quarterly figures"

// The composer's attachment strip is a Rune island (#165): CPU rasterizer on
// a headless CI.
test.beforeEach(async ({ page }) => {
  await runeInit(page)
})

test("groups a subagent under its parent and opens it with a back link", async ({ page }) => {
  const external = guardExternalRequests(page)

  await page.goto("/")
  await expect(page).toHaveURL(/\/login$/)
  await login(page)

  // The fake backend seeds one deterministic parent/child pair.
  const toggle = page.locator(
    '[data-testid="session-children-toggle"][data-session-id="ses_subagent_parent"]',
  )
  const child = page.locator(
    '[data-testid="session-child"][data-session-id="ses_subagent_child"]',
  )

  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute("aria-expanded", "false")
  await expect(toggle).toHaveText("1")
  await expect(child).toBeHidden()
  // A child is rendered in the nested list only, never as a second top-level row.
  await expect(
    page.locator('[data-testid="session-item"][data-session-id="ses_subagent_child"]'),
  ).toHaveCount(0)

  await toggle.click()
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  await expect(child).toBeVisible()
  await expect(child).toContainText("in Quarterly report review")
  // The row label is a Rune island (#165, #261): the host aria-label is the
  // sole accessible representation, with the mirror hidden from the a11y tree.
  await expect(
    child.locator('[data-testid="rune-surface"][data-rune-island="openchat-session-row-label"]'),
  ).toHaveAttribute("data-rune-status", "ready", { timeout: 60_000 })
  expect(await child.ariaSnapshot()).not.toContain("document:")

  await child.click()
  await expect(page).toHaveURL(/\/c\/ses_subagent_child$/)
  await expect(
    page.getByRole("heading", { level: 1, name: "Agent: check the figures" }),
  ).toBeVisible()

  const back = page.getByTestId("parent-link")
  await expect(back).toHaveAttribute("href", "/c/ses_subagent_parent")
  await expect(back).toContainText("Quarterly report review")
  await back.click()
  await expect(page).toHaveURL(/\/c\/ses_subagent_parent$/)
  await expect(
    page.getByRole("heading", { level: 1, name: "Quarterly report review" }),
  ).toBeVisible()

  expect(external).toEqual([])
})

test("shows a delegated run row, opens its thread, and stops it from the Status panel", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)

  const seeded = await page.request.post(`${BFF}/api/__fake/job`, {
    data: {
      id: SUBAGENT_JOB_ID,
      sessionID: "ses_subagent_parent",
      childSessionID: "ses_subagent_child",
      kind: "subagent",
      status: "running",
      started: Date.now() - 3_000,
      title: SUBAGENT_TITLE,
    },
  })
  expect(seeded.ok()).toBeTruthy()

  await page.goto("/c/ses_subagent_parent")
  await expect(
    page.getByRole("heading", { level: 1, name: "Quarterly report review" }),
  ).toBeVisible()

  const row = page.locator(`[data-testid="subagent-run"][data-job-id="${SUBAGENT_JOB_ID}"]`)
  await expect(row).toBeVisible()
  await expect(row).toHaveAttribute("data-status", "running")
  await expect(row.getByTestId("subagent-run-status")).toHaveText("Running")
  await expect(row.getByTestId("subagent-run-duration")).toContainText("Duration:")
  const toggle = row.getByTestId("subagent-run-toggle")
  await expect(toggle).toHaveAccessibleName(`Subagent run: ${SUBAGENT_TITLE}, Running`)

  // Expand with the keyboard: only honest details and the thread link show.
  await toggle.focus()
  await page.keyboard.press("Enter")
  await expect(toggle).toHaveAttribute("aria-expanded", "true")
  const detail = row.getByTestId("subagent-run-detail")
  await expect(detail).toContainText("Started:")
  await expect(detail).not.toContainText("Finished:")
  await expect(detail).toContainText(
    "The result and replies stay in the subagent's conversation",
  )
  const open = detail.getByTestId("subagent-run-open")
  await expect(open).toHaveAttribute("href", "/c/ses_subagent_child")
  await expect(open).toHaveAccessibleName(`Open thread: ${SUBAGENT_TITLE}`)
  await open.click()
  await expect(page).toHaveURL(/\/c\/ses_subagent_child$/)
  await expect(
    page.getByRole("heading", { level: 1, name: "Agent: check the figures" }),
  ).toBeVisible()
  await page.goBack()
  await expect(page).toHaveURL(/\/c\/ses_subagent_parent$/)
  await expect(row).toBeVisible()

  const trigger = page.getByTestId("subagent-status-trigger")
  await expect(trigger).toHaveAccessibleName("Status")
  await trigger.click()
  const panel = page.getByTestId("subagent-status-panel")
  const statusRow = panel.locator(
    `[data-testid="subagent-status-row"][data-job-id="${SUBAGENT_JOB_ID}"]`,
  )
  await expect(statusRow).toBeVisible()
  await expect(statusRow.getByTestId("subagent-status-row-status")).toHaveText("Running")
  await expect(
    statusRow.getByRole("link", { name: `Open thread: ${SUBAGENT_TITLE}` }),
  ).toHaveAttribute("href", "/c/ses_subagent_child")

  await statusRow.getByTestId("subagent-status-stop").click()
  const note = statusRow.getByTestId("subagent-status-stop-note")
  await expect(note).toContainText("Stop this subagent only")
  await expect(note).toContainText("does not pause the chat or change any schedule")
  await expect(statusRow.getByTestId("subagent-status-stop-cancel")).toBeFocused()
  await statusRow.getByTestId("subagent-status-stop-cancel").click()
  await expect(statusRow.getByTestId("subagent-status-stop")).toBeVisible()

  await statusRow.getByTestId("subagent-status-stop").click()
  await statusRow.getByTestId("subagent-status-stop-confirm").click()
  await expect(page.getByTestId("subagent-status-notice")).toHaveText(
    `Stopped: ${SUBAGENT_TITLE}.`,
  )
  await expect(statusRow).toHaveCount(0)

  // No optimistic fake state: the row settled from the real refreshed jobs.
  await expect(row).toHaveAttribute("data-status", "cancelled")
  await expect(row.getByTestId("subagent-run-status")).toHaveText("Stopped")
  await expect(toggle).toHaveAccessibleName(`Subagent run: ${SUBAGENT_TITLE}, Stopped`)
  await expect(row.getByTestId("subagent-run-duration")).not.toHaveText("")

  await page.keyboard.press("Escape")
  await expect(panel).toHaveCount(0)
  await expect(trigger).toBeFocused()
  expect(external).toEqual([])
})

test("keeps the Status trigger reachable without horizontal overflow at 390px", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto("/")
  await login(page)
  await page.goto("/c/ses_subagent_parent")
  await expect(
    page.getByRole("heading", { level: 1, name: "Quarterly report review" }),
  ).toBeVisible()

  const trigger = page.getByTestId("subagent-status-trigger")
  await expect(trigger).toBeVisible()
  await expect(trigger).toHaveClass(/pointer-coarse:min-h-11/)
  await expect(trigger).toHaveClass(/pointer-coarse:min-w-11/)

  await trigger.click()
  const panel = page.getByTestId("subagent-status-panel")
  await expect(panel).toBeVisible()
  const box = await panel.boundingBox()
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
  expect(overflow).toBeLessThanOrEqual(1)

  await page.setViewportSize({ width: 320, height: 740 })
  const narrowBox = await panel.boundingBox()
  expect(narrowBox?.x ?? -1).toBeGreaterThanOrEqual(0)
  expect((narrowBox?.x ?? 0) + (narrowBox?.width ?? 0)).toBeLessThanOrEqual(320)
  const narrowOverflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(narrowOverflow).toBeLessThanOrEqual(1)
  expect(external).toEqual([])
})

test("keeps the Status panel inside a 390px header with the files toggle visible", async ({
  page,
}) => {
  const external = guardExternalRequests(page)
  await page.goto("/")
  await login(page)
  await startChat(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await page.getByTestId("attachment-input").setInputFiles({
    name: E2E_PDF_NAME,
    mimeType: "application/pdf",
    buffer: E2E_PDF_BYTES,
  })
  await readyAttachmentChip(page, E2E_PDF_NAME)
  await page.getByTestId("composer").fill("Status overflow probe")
  await page.getByTestId("send").click()
  await expect(page.getByTestId("message-user").last()).toContainText("Status overflow probe")
  await expect(page.getByTestId("session-files-toggle")).toBeVisible()

  const trigger = page.getByTestId("subagent-status-trigger")
  await expect(trigger).toBeVisible()
  await trigger.click()
  const panel = page.getByTestId("subagent-status-panel")
  await expect(panel).toBeVisible()
  const box = await panel.boundingBox()
  expect(box?.x ?? -1).toBeGreaterThanOrEqual(0)
  expect((box?.x ?? 0) + (box?.width ?? 0)).toBeLessThanOrEqual(390)
  const overflow = await page.evaluate(
    () => document.documentElement.scrollWidth - window.innerWidth,
  )
  expect(overflow).toBeLessThanOrEqual(1)
  expect(external).toEqual([])
})
