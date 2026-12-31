import type { BackgroundJob } from "@openchat/contracts"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { groupActivityJobs, jobAfterStopped, taskSteerSessionID } from "../src/tasks/activity"
import {
  activityState,
  child,
  renderPage,
  resetActivityMock,
} from "./tasks-activity-harness"

beforeEach(() => {
  resetActivityMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("activity grouping (pure)", () => {
  it("groups empty input into four empty groups", () => {
    expect(groupActivityJobs([], new Set())).toEqual({
      waiting: [], running: [], done: [], failed: [],
    })
  })

  it("puts a running task with a pending approval into waiting only", () => {
    const groups = groupActivityJobs(activityState.jobRows, new Set(["ses_child"]))
    expect(groups.waiting.map((job) => job.id)).toEqual(["job_wait", "job_done"].filter((id) => id === "job_wait"))
    expect(groups.running.map((job) => job.id)).toEqual(["job_run"])
    expect(groups.done.map((job) => job.id)).toEqual(["job_done"])
    expect(groups.failed.map((job) => job.id)).toEqual(["job_err"])
    // Settle successor follows group order; the last row has none (heading).
    expect(jobAfterStopped(groups, "job_wait")).toBe("job_run")
    expect(jobAfterStopped(groups, "job_err")).toBeNull()
  })

  it("steers only running subagent tasks", () => {
    expect(taskSteerSessionID(activityState.jobRows[0] as BackgroundJob)).toBe("ses_child")
    expect(taskSteerSessionID(activityState.jobRows[1] as BackgroundJob)).toBeUndefined()
    expect(taskSteerSessionID(activityState.jobRows[2] as BackgroundJob)).toBeUndefined()
    expect(
      taskSteerSessionID({ ...(activityState.jobRows[0] as BackgroundJob), childSessionID: "ses_kid" }),
    ).toBe("ses_kid")
    // Positive identification is required: a host that omitted
    // childSessionID must not be steered via the owning session fallback.
    const unidentified = { ...(activityState.jobRows[0] as BackgroundJob) }
    delete unidentified.childSessionID
    expect(taskSteerSessionID(unidentified)).toBeUndefined()
  })

  it("never puts shell jobs or child-less subagents into waiting", () => {
    const shell = {
      ...(activityState.jobRows[1] as BackgroundJob),
      childSessionID: "ses_child",
    }
    const childless = { ...(activityState.jobRows[0] as BackgroundJob) }
    delete childless.childSessionID
    const groups = groupActivityJobs([shell, childless], new Set(["ses_child"]))
    expect(groups.waiting).toEqual([])
    expect(groups.running.map((job) => job.id)).toEqual(["job_run", "job_wait"])
  })
})

describe("activity view", () => {
  it("renders state groups, the approvals link, parent link and unverified label", async () => {
    const user = userEvent.setup()
    renderPage()

    expect(await screen.findByRole("heading", { name: "1 task waiting" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "1 task running" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "1 task done" })).toBeVisible()
    expect(screen.getByRole("heading", { name: "1 task failed" })).toBeVisible()

    const waitingRow = within(screen.getByTestId("tasks-activity-group-waiting")).getByTestId("tasks-job")
    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    expect(within(waitingRow).getByTestId("tasks-activity-approvals")).toHaveAttribute("href", "/approvals")
    const parent = within(waitingRow).getByTestId("tasks-activity-parent")
    expect(parent).toHaveAttribute("href", "/c/ses_parent")
    expect(within(waitingRow).getByTestId("tasks-job-session")).toHaveAttribute("href", "/c/ses_child")

    const doneRow = within(screen.getByTestId("tasks-activity-group-done")).getByTestId("tasks-job")
    await user.click(within(doneRow).getByTestId("tasks-activity-toggle"))
    expect(within(doneRow).getByTestId("tasks-activity-unverified")).toHaveTextContent(/No result is attached/)
  })

  it("stops a running task without touching its schedule", async () => {
    const user = userEvent.setup()
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")

    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop"))
    const note = within(waitingRow).getByTestId("tasks-activity-stop-note")
    expect(note).toHaveTextContent(/does not pause the agent/)
    expect(note).toHaveTextContent(/does not pause or delete any schedule/)
    // Entering stop-confirm parks focus on the safe choice (Cancel).
    expect(within(waitingRow).getByTestId("tasks-activity-stop-cancel")).toHaveFocus()
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop-confirm"))

    await waitFor(() => expect(activityState.interrupted).toEqual(["ses_child"]))
    // Confirm success settles focus on the next row's toggle, never <body>.
    const nextToggle = within(
      within(await screen.findByTestId("tasks-activity-group-running")).getByTestId("tasks-job"),
    ).getByTestId("tasks-activity-toggle")
    await waitFor(() => expect(nextToggle).toHaveFocus())
    expect(await screen.findByTestId("tasks-activity-notice")).toHaveTextContent(/Stopped:/)
    // The schedule on the same page is untouched by the task stop.
    const scheduleRow = screen.getByTestId("tasks-schedule")
    expect(within(scheduleRow).getByTestId("tasks-schedule-status")).toHaveTextContent("Active")
  })

  it("redirects a follow-up into the running task conversation", async () => {
    const user = userEvent.setup()
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")

    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    fireEvent.change(within(waitingRow).getByTestId("tasks-activity-redirect"), {
      target: { value: "Focus on the failing test" },
    })
    await user.click(within(waitingRow).getByTestId("tasks-activity-redirect-send"))

    await waitFor(() => expect(activityState.prompted).toHaveLength(1))
    expect(activityState.prompted[0]).toEqual({
      sessionID: "ses_child",
      body: { text: "Focus on the failing test", delivery: "queue" },
    })
    expect(await screen.findByTestId("tasks-activity-notice")).toHaveTextContent(/Follow-up sent/)
  })

  it("offers no stop or redirect for a running shell job", async () => {
    const user = userEvent.setup()
    renderPage()
    const row = within(
      await screen.findByTestId("tasks-activity-group-running"),
    ).getByTestId("tasks-job")
    await user.click(within(row).getByTestId("tasks-activity-toggle"))
    expect(within(row).queryByTestId("tasks-activity-stop")).toBeNull()
    expect(within(row).queryByTestId("tasks-activity-redirect")).toBeNull()
  })

  it("returns focus to Stop when stop-confirm is cancelled", async () => {
    const user = userEvent.setup()
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")
    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop"))
    expect(within(waitingRow).getByTestId("tasks-activity-stop-cancel")).toHaveFocus()
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop-cancel"))
    await waitFor(() =>
      expect(within(waitingRow).getByTestId("tasks-activity-stop")).toHaveFocus(),
    )
    expect(activityState.interrupted).toEqual([])
  })

  it("restores focus to Confirm stop when the stop request fails", async () => {
    const user = userEvent.setup()
    activityState.failInterrupt = true
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")
    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop"))
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop-confirm"))
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be stopped/)
    await waitFor(() =>
      expect(within(waitingRow).getByTestId("tasks-activity-stop-confirm")).toHaveFocus(),
    )
  })

  it("parks focus on the notice while a held stop is in flight, then restores Confirm on failure", async () => {
    const user = userEvent.setup()
    activityState.failInterrupt = true
    let release!: () => void
    activityState.interruptHold = new Promise<void>((resolve) => {
      release = resolve
    })
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")
    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    await user.click(within(waitingRow).getByTestId("tasks-activity-stop"))
    const confirm = within(waitingRow).getByTestId("tasks-activity-stop-confirm")
    // Synchronous dispatch: the stop is held in flight, so focus must sit
    // on the parked notice — never dropped to <body> by the disabled button.
    fireEvent.click(confirm)
    await waitFor(() => expect(screen.getByTestId("tasks-activity-notice")).toHaveFocus())
    expect(confirm).toBeDisabled()

    release()
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not be stopped/)
    await waitFor(() => expect(confirm).toHaveFocus())
  })

  it("scopes redirect drafts per job so a draft for A never sends to B", async () => {
    const user = userEvent.setup()
    activityState.jobRows = [
      ...activityState.jobRows,
      {
        id: "job_other",
        sessionID: "ses_parent",
        childSessionID: "ses_other",
        kind: "subagent",
        status: "running",
        started: 1_200,
        title: "Other task",
      },
    ]
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")
    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    fireEvent.change(within(waitingRow).getByTestId("tasks-activity-redirect"), {
      target: { value: "Instruction for the waiting task" },
    })

    const runningGroup = await screen.findByTestId("tasks-activity-group-running")
    const otherRow = within(runningGroup)
      .getAllByTestId("tasks-job")
      .find((row) => row.textContent.includes("Other task")) as HTMLElement
    await user.click(within(otherRow).getByTestId("tasks-activity-toggle"))
    // B starts empty; A's draft is not offered (or sent) here.
    expect(within(otherRow).getByTestId("tasks-activity-redirect")).toHaveValue("")
    expect(within(otherRow).getByTestId("tasks-activity-redirect-send")).toBeDisabled()
    fireEvent.change(within(otherRow).getByTestId("tasks-activity-redirect"), {
      target: { value: "Instruction for the other task" },
    })
    await user.click(within(otherRow).getByTestId("tasks-activity-redirect-send"))
    await waitFor(() => expect(activityState.prompted).toHaveLength(1))
    expect(activityState.prompted[0]).toEqual({
      sessionID: "ses_other",
      body: { text: "Instruction for the other task", delivery: "queue" },
    })
  })

  it("restores focus to Send when a redirect fails", async () => {
    const user = userEvent.setup()
    activityState.failPrompt = true
    renderPage()
    const waitingRow = within(
      await screen.findByTestId("tasks-activity-group-waiting"),
    ).getByTestId("tasks-job")
    await user.click(within(waitingRow).getByTestId("tasks-activity-toggle"))
    fireEvent.change(within(waitingRow).getByTestId("tasks-activity-redirect"), {
      target: { value: "Please retry differently" },
    })
    await user.click(within(waitingRow).getByTestId("tasks-activity-redirect-send"))
    expect(await screen.findByRole("alert")).toHaveTextContent(/follow-up could not be sent/)
    await waitFor(() =>
      expect(within(waitingRow).getByTestId("tasks-activity-redirect-send")).toHaveFocus(),
    )
  })

  it("marks waiting unknown when the approvals read fails and restores it on success", async () => {
    const user = userEvent.setup()
    activityState.failPermissions = true
    renderPage()
    expect(await screen.findByTestId("tasks-activity-waiting-unknown")).toHaveTextContent(
      "Waiting state couldn't be checked right now.",
    )
    expect(screen.queryByTestId("tasks-activity-group-waiting")).toBeNull()
    // The subagent sits in Running while waiting is unknown.
    expect(screen.getByTestId("tasks-activity-group-running")).toHaveTextContent("Review the diff")

    activityState.failPermissions = false
    const scheduleRow = screen.getByTestId("tasks-schedule")
    await user.click(within(scheduleRow).getByTestId("tasks-pause"))
    expect(await screen.findByTestId("tasks-activity-group-waiting")).toBeVisible()
    expect(screen.queryByTestId("tasks-activity-waiting-unknown")).toBeNull()
  })

  it("links the parent by raw id when the parent row is not loaded", async () => {
    const user = userEvent.setup()
    activityState.sessions = [{ ...child, id: "ses_orphan", parentID: "ses_missing" }]
    activityState.jobRows = [
      {
        id: "job_orphan",
        sessionID: "ses_orphan",
        childSessionID: "ses_orphan",
        kind: "subagent",
        status: "running",
        started: 1_000,
        title: "Orphan task",
      },
    ]
    renderPage()
    const row = within(
      await screen.findByTestId("tasks-activity-group-running"),
    ).getByTestId("tasks-job")
    await user.click(within(row).getByTestId("tasks-activity-toggle"))
    const parentLink = within(row).getByTestId("tasks-activity-parent")
    expect(parentLink).toHaveAttribute("href", "/c/ses_missing")
    expect(parentLink).toHaveTextContent("Open parent chat: ses_missing")
  })

  it("labels an unknown job status defensively", async () => {
    const first = activityState.jobRows[0] as BackgroundJob
    ;(first as { status: string }).status = "mystery"
    renderPage()
    const failedGroup = await screen.findByTestId("tasks-activity-group-failed")
    const row = within(failedGroup)
      .getAllByTestId("tasks-job")
      .find((candidate) => candidate.textContent.includes("Review the diff")) as HTMLElement
    expect(within(row).getByTestId("tasks-job-status")).toHaveTextContent("Unknown state")
  })

  it("marks rows stale when a silent reload fails instead of freezing", async () => {
    const user = userEvent.setup()
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")
    activityState.failGet = true
    await user.click(within(row).getByTestId("tasks-pause"))
    expect(await screen.findByTestId("tasks-activity-stale")).toBeVisible()
    expect(screen.getByTestId("tasks-schedules-stale")).toHaveTextContent(/out of date/)
    expect(screen.getByTestId("tasks-schedule")).toBeVisible()
  })
})
