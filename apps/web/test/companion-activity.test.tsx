import type { BackgroundJob, Companion, SessionInfo } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { CompanionActivityControl } from "../src/companion/CompanionActivityControl"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ jobs: vi.fn() }))

vi.mock("../src/api/client", () => ({
  api: { jobs: mocks.jobs },
  ApiError: class ApiError extends Error {},
}))

const companion: Companion = {
  id: "c1",
  agentID: "general",
  sessionID: "ses_companion",
  displayName: "Mia",
  createdAt: "2026-12-17T00:00:00.000Z",
  updatedAt: "2026-12-17T00:00:00.000Z",
}

const companionSession: SessionInfo = {
  id: "ses_companion",
  title: "Mia",
  directory: "/workspace",
  created: 1,
  updated: 1,
  pinned: false,
  archived: false,
  paused: false,
}

const childSession: SessionInfo = {
  ...companionSession,
  id: "ses_child",
  title: "Delegated review",
  parentID: companionSession.id,
}

const otherSession: SessionInfo = {
  ...companionSession,
  id: "ses_other",
  title: "Unrelated chat",
}

function job(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id: "job_1",
    sessionID: companionSession.id,
    kind: "subagent",
    status: "running",
    title: "Build docs",
    started: 1_000,
    ...overrides,
  }
}

function renderControl(locale: "en" | "de" = "en", sessions: SessionInfo[] = [companionSession, childSession]) {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter>
        <CompanionActivityControl
          companion={companion}
          sessions={sessions}
          triggerClassName="btn btn-ghost btn-sm btn-square"
        />
      </MemoryRouter>
    </I18nProvider>,
  )
}

async function enabledTrigger() {
  const trigger = await screen.findByTestId("companion-header-activity")
  await waitFor(() => expect(trigger).not.toHaveAttribute("aria-disabled"))
  return trigger
}

beforeEach(() => {
  mocks.jobs.mockReset().mockResolvedValue([])
})

describe("Companion header activity", () => {
  it("opens the shared jobs list, scopes it to the Companion and restores focus on Escape", async () => {
    const user = userEvent.setup()
    mocks.jobs.mockResolvedValue([job()])
    renderControl()

    const trigger = await enabledTrigger()
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    await user.click(trigger)

    const panel = await screen.findByTestId("companion-activity")
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    await waitFor(() => expect(panel).toHaveFocus())
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent("Activity for Mia.")
    // The header view reads the same /api/jobs response /tasks renders.
    expect(mocks.jobs).toHaveBeenCalled()
    expect(within(panel).getByTestId("tasks-job")).toHaveTextContent("Build docs")

    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("companion-activity")).toBeNull())
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })

  it("closes from its own close button and returns focus to the trigger", async () => {
    const user = userEvent.setup()
    renderControl()

    const trigger = await enabledTrigger()
    await user.click(trigger)
    await user.click(await screen.findByTestId("companion-activity-close"))

    await waitFor(() => expect(screen.queryByTestId("companion-activity")).toBeNull())
    expect(trigger).toHaveFocus()
  })

  it("stays unavailable with its reason when the host has no activity data", async () => {
    const user = userEvent.setup()
    mocks.jobs.mockRejectedValue(new Error("unavailable"))
    renderControl()

    const trigger = await screen.findByTestId("companion-header-activity")
    await waitFor(() => expect(trigger).toHaveAttribute("aria-disabled", "true"))
    expect(trigger).toHaveAccessibleDescription(
      "Activity is unavailable: the host did not provide activity data.",
    )
    // aria-disabled keeps the control focusable so its reason stays reachable.
    trigger.focus()
    expect(trigger).toHaveFocus()
    await user.click(trigger)
    expect(screen.queryByTestId("companion-activity")).toBeNull()
  })

  it("retries a failed read from the trigger instead of staying dead", async () => {
    const user = userEvent.setup()
    mocks.jobs.mockRejectedValueOnce(new Error("unavailable"))
    mocks.jobs.mockResolvedValue([job()])
    renderControl()

    const trigger = await screen.findByTestId("companion-header-activity")
    await waitFor(() => expect(trigger).toHaveAttribute("aria-disabled", "true"))

    await user.click(trigger)
    await waitFor(() => expect(trigger).not.toHaveAttribute("aria-disabled"))

    await user.click(trigger)
    const panel = await screen.findByTestId("companion-activity")
    expect(within(panel).getByTestId("tasks-job")).toHaveTextContent("Build docs")
  })

  it("scopes to the Companion's session subtree and hides unrelated jobs", async () => {
    const user = userEvent.setup()
    mocks.jobs.mockResolvedValue([
      job({ id: "job_child", sessionID: childSession.id, title: "Child task" }),
      job({ id: "job_other", sessionID: otherSession.id, title: "Other task" }),
    ])
    renderControl("en", [companionSession, childSession, otherSession])

    await user.click(await enabledTrigger())
    const panel = await screen.findByTestId("companion-activity")
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent("Activity for Mia.")
    expect(within(panel).getAllByTestId("tasks-job")).toHaveLength(1)
    expect(within(panel).getByTestId("tasks-job")).toHaveTextContent("Child task")
  })

  it("falls back to the workspace list with an explicit note when nothing belongs to the Companion", async () => {
    const user = userEvent.setup()
    mocks.jobs.mockResolvedValue([
      job({ id: "job_other", sessionID: otherSession.id, title: "Other task" }),
    ])
    renderControl("en", [companionSession, otherSession])

    await user.click(await enabledTrigger())
    const panel = await screen.findByTestId("companion-activity")
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(
      "No activity belongs to Mia; showing all workspace activity.",
    )
    expect(within(panel).getByTestId("tasks-job")).toHaveTextContent("Other task")
  })

  it("keeps the separator label in the German catalogue", async () => {
    mocks.jobs.mockResolvedValue([job()])
    renderControl("de")

    await enabledTrigger()
    expect(screen.getByTestId("companion-header-activity")).toHaveAccessibleName(
      "Begleiter-Aktivität",
    )
  })
})
