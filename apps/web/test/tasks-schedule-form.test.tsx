import { fireEvent, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  activityState,
  renderPage,
  resetActivityMock,
} from "./tasks-activity-harness"

beforeEach(() => {
  resetActivityMock()
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("schedule form timings", () => {
  it("creates an every schedule with timezone/end date and shows the saved summary", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")

    await user.type(screen.getByTestId("tasks-create-prompt"), "Hourly check")
    await user.click(screen.getByTestId("tasks-create-mode-every"))
    await user.clear(screen.getByTestId("tasks-create-every"))
    await user.type(screen.getByTestId("tasks-create-every"), "2 hours")
    await user.type(screen.getByTestId("tasks-create-timezone"), "+02:00")
    const futureEndDate = new Date(Date.now() + 7 * 86_400_000).toISOString().slice(0, 16)
    fireEvent.change(screen.getByTestId("tasks-create-enddate"), {
      target: { value: futureEndDate },
    })
    await user.click(screen.getByTestId("tasks-create-submit"))

    await waitFor(() => expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent(/Schedule created/))
    expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent(/Timezone \+02:00/)
    expect(activityState.createdBodies[0]).toMatchObject({
      prompt: "Hourly check",
      every: "2 hours",
      timezone: "+02:00",
      endDate: new Date(futureEndDate).toISOString(),
    })
  })

  it("serializes the selected local one-shot date as an explicit instant", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")
    await user.type(screen.getByTestId("tasks-create-prompt"), "Reminder fixture")
    await user.click(screen.getByTestId("tasks-create-mode-at"))
    const selected = `${new Date().getFullYear() + 1}-01-05T19:00`
    fireEvent.change(screen.getByTestId("tasks-create-datetime"), { target: { value: selected } })
    await user.click(screen.getByTestId("tasks-create-submit"))
    await waitFor(() => expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent(/Schedule created/))
    expect(activityState.createdBodies[0]).toMatchObject({ ends: { at: new Date(selected).toISOString() } })
  })

  it("creates a recurring schedule with an IANA timezone and forwards it to the API", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")

    await user.type(screen.getByTestId("tasks-create-prompt"), "Weekday check")
    await user.click(screen.getByTestId("tasks-create-mode-cron"))
    await user.clear(screen.getByTestId("tasks-create-cron"))
    await user.type(screen.getByTestId("tasks-create-cron"), "0 9 * * 1-5")
    await user.type(screen.getByTestId("tasks-create-timezone"), "Europe/Vienna")
    await user.click(screen.getByTestId("tasks-create-submit"))

    await waitFor(() => expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent(/Schedule created/))
    expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent(/Timezone Europe\/Vienna/)
    expect(activityState.createdBodies[0]).toMatchObject({
      prompt: "Weekday check",
      cron: "0 9 * * 1-5",
      timezone: "Europe/Vienna",
    })
  })

  it("lists watched events before an event schedule can be created", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")

    await user.type(screen.getByTestId("tasks-create-prompt"), "On change")
    await user.click(screen.getByTestId("tasks-create-mode-event"))
    expect(await screen.findByTestId("tasks-create-event-server")).toBeVisible()
    // Nothing to confirm before the list was even read.
    expect(screen.getByTestId("tasks-create-submit")).toBeDisabled()

    await user.click(screen.getByTestId("tasks-create-events-list"))
    const options = await screen.findAllByTestId("tasks-create-event-option")
    expect(options).toHaveLength(3)
    const [pushOption, pullOption, argsOption] = options as HTMLElement[]
    expect(pushOption).toBeVisible()
    expect(pullOption).toBeDisabled()
    expect(argsOption).toBeDisabled()
    expect(screen.getByText(/does not push, so it cannot start a schedule/)).toBeVisible()
    expect(screen.getByText(/needs arguments this form can't provide/)).toBeVisible()
    expect(screen.getByTestId("tasks-create-events-ready")).toHaveTextContent("1 event available")
    await waitFor(() => expect(pushOption).toHaveFocus())
    expect(screen.getByTestId("tasks-create-submit")).toBeDisabled()
    expect(screen.getByText(/Nothing is monitored until you create the schedule/)).toBeVisible()

    await user.click(pushOption as HTMLElement)
    expect(screen.getByTestId("tasks-create-submit")).not.toBeDisabled()
    await user.click(screen.getByTestId("tasks-create-submit"))

    await waitFor(() => expect(screen.getByTestId("tasks-create-notice")).toHaveTextContent(/On event filesystem:file-changed/))
    expect(activityState.createdBodies[0]).toMatchObject({
      event: { server: "filesystem", event: "file-changed" },
    })
  })

  it("labels duration and datetime inputs and marks them required", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")

    const duration = screen.getByTestId("tasks-create-duration")
    expect(screen.getByLabelText(/Duration \(for example, 30 minutes\)/)).toBe(duration)
    expect(duration).toHaveAttribute("aria-required", "true")

    await user.click(screen.getByTestId("tasks-create-mode-at"))
    const datetime = screen.getByTestId("tasks-create-datetime")
    expect(screen.getByLabelText(/Date and time/)).toBe(datetime)
    expect(datetime).toHaveAttribute("aria-required", "true")

    // The radio keeps the timing-kind name; the value input keeps its own.
    expect(screen.getByRole("radio", { name: "At a time" })).toBeVisible()
  })

  it("flags an invalid cron at submit, focuses it and creates nothing", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")
    await user.type(screen.getByTestId("tasks-create-prompt"), "Bounded cron")
    await user.click(screen.getByTestId("tasks-create-mode-cron"))
    const cronInput = screen.getByTestId("tasks-create-cron")
    await user.clear(cronInput)
    await user.type(cronInput, "60 * * * *")
    // Invalid-but-filled stays submittable so the field error is reachable.
    expect(screen.getByTestId("tasks-create-submit")).not.toBeDisabled()
    await user.click(screen.getByTestId("tasks-create-submit"))

    expect(await screen.findByText(/five Cron fields within bounds/)).toBeVisible()
    expect(cronInput).toHaveAttribute("aria-invalid", "true")
    expect(cronInput).toHaveAttribute("aria-describedby", expect.stringContaining("tasks-create-cron-hint"))
    expect(cronInput).toHaveFocus()
    expect(activityState.createdBodies).toEqual([])
  })

  it("flags an every interval below one minute at submit", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")
    await user.type(screen.getByTestId("tasks-create-prompt"), "Too often")
    await user.click(screen.getByTestId("tasks-create-mode-every"))
    const everyInput = screen.getByTestId("tasks-create-every")
    await user.clear(everyInput)
    await user.type(everyInput, "30 seconds")
    await user.click(screen.getByTestId("tasks-create-submit"))

    expect(await screen.findByText(/at least 1 minute/)).toBeVisible()
    expect(everyInput).toHaveAttribute("aria-invalid", "true")
    expect(everyInput).toHaveFocus()
    expect(activityState.createdBodies).toEqual([])
  })

  it("keeps submit enabled for an empty prompt so its field error is reachable", async () => {
    const user = userEvent.setup()
    renderPage()
    await screen.findByTestId("tasks-create-form")
    const submit = screen.getByTestId("tasks-create-submit")
    expect(submit).not.toBeDisabled()
    await user.click(submit)
    expect(await screen.findByText(/Enter the task the server should run/)).toBeVisible()
    expect(screen.getByTestId("tasks-create-prompt")).toHaveFocus()
    expect(screen.getByTestId("tasks-create-prompt")).toHaveAttribute("aria-required", "true")
  })

  it("shows a retryable alert when the MCP server catalogue fails to load", async () => {
    const user = userEvent.setup()
    activityState.failApps = true
    renderPage()
    await screen.findByTestId("tasks-create-form")
    await user.type(screen.getByTestId("tasks-create-prompt"), "On change")
    await user.click(screen.getByTestId("tasks-create-mode-event"))

    expect(await screen.findByTestId("tasks-create-event-servers-error")).toHaveTextContent(
      /could not be loaded/,
    )
    activityState.failApps = false
    await user.click(screen.getByTestId("tasks-create-event-servers-retry"))
    expect(await screen.findByTestId("tasks-create-event-server")).toBeVisible()
    await waitFor(() =>
      expect(screen.queryByTestId("tasks-create-event-servers-error")).toBeNull(),
    )
    expect(screen.getByTestId("tasks-create-event-server")).not.toBeDisabled()
  })

  it("explains pause is not delete in the delete confirmation", async () => {
    const user = userEvent.setup()
    renderPage()
    const row = await screen.findByTestId("tasks-schedule")
    await user.click(within(row).getByTestId("tasks-delete"))
    expect(within(row).getByTestId("tasks-delete-note")).toHaveTextContent(/Pausing only stops future runs/)
  })
})
