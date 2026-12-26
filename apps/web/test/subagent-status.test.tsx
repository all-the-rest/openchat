import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState, type ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SubagentStatus, subagentStatusTriggerSeat } from "../src/chat/SubagentStatus"
import { SubagentStatusPanel } from "../src/chat/SubagentStatusPanel"
import type { SubagentRunsValue } from "../src/chat/useSubagentRuns"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  jobs: vi.fn(async (): Promise<BackgroundJob[]> => []),
  interrupt: vi.fn(async (_sessionID: string): Promise<void> => undefined),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the island contract while the host button keeps
// its semantics, classes and visible localized label.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
    return <div data-testid="rune-surface" data-rune-island={island} className={className} />
  },
}))

const parent: SessionInfo = {
  id: "ses_parent",
  title: "Quarterly report review",
  directory: "/workspace",
  created: 1,
  updated: 1,
  pinned: false,
  archived: false,
  paused: false,
}

const child: SessionInfo = {
  ...parent,
  id: "ses_child",
  title: "Check the figures",
  parentID: "ses_parent",
}

function job(overrides: Partial<BackgroundJob> = {}): BackgroundJob {
  return {
    id: "job_check",
    sessionID: "ses_parent",
    childSessionID: "ses_child",
    kind: "subagent",
    status: "running",
    started: 1_000,
    title: "Check the figures",
    ...overrides,
  }
}

function makeState(overrides: Partial<SubagentRunsValue> = {}): SubagentRunsValue {
  return {
    jobs: [job()],
    status: "ready",
    stale: false,
    refresh: vi.fn(async () => [job()]),
    retry: vi.fn(async () => true),
    ...overrides,
  }
}

function wrap(node: ReactNode, locale: "en" | "de" = "en") {
  return (
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        <MemoryRouter>{node}</MemoryRouter>
      </I18nProvider>
    </ThemeProvider>
  )
}

function renderPanel(state: SubagentRunsValue, locale: "en" | "de" = "en") {
  return render(wrap(<SubagentStatusPanel state={state} sessions={[parent, child]} />, locale))
}

function StatusHarness({
  initialJobs,
  refreshResult = true,
  settleOnRefresh = true,
  onRefresh,
}: {
  initialJobs: BackgroundJob[]
  refreshResult?: boolean
  settleOnRefresh?: boolean
  onRefresh?: () => void
}) {
  const [jobs, setJobs] = useState(initialJobs)
  const state: SubagentRunsValue = {
    jobs,
    status: "ready",
    stale: false,
    refresh: async () => {
      onRefresh?.()
      if (!refreshResult) return null
      if (!settleOnRefresh) return jobs
      const next = jobs.map((entry) =>
        entry.status === "running"
          ? { ...entry, status: "cancelled" as const, finished: 2_500 }
          : entry,
      )
      setJobs(next)
      return next
    },
    retry: vi.fn(async () => true),
  }
  return <SubagentStatus state={state} sessions={[parent, child]} />
}

beforeEach(() => {
  mocks.jobs.mockReset()
  mocks.jobs.mockResolvedValue([])
  mocks.interrupt.mockReset()
  mocks.interrupt.mockResolvedValue(undefined)
})

describe("SubagentStatus trigger and panel states", () => {
  it("is a labelled top-bar control with a 44px coarse target, Escape and outside-close focus rules", async () => {
    const user = userEvent.setup()
    render(wrap(<SubagentStatus state={makeState({ jobs: [] })} sessions={[parent, child]} />))
    const trigger = screen.getByTestId("subagent-status-trigger")
    expect(trigger).toHaveAccessibleName("Status")
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger).toHaveClass("pointer-coarse:min-h-11", "pointer-coarse:min-w-11")

    await user.click(trigger)
    const panel = screen.getByRole("dialog", { name: "Subagent status" })
    expect(panel).toHaveFocus()
    expect(screen.getByRole("heading", { name: "Running subagents" })).toBeInTheDocument()
    expect(screen.getByTestId("subagent-status-empty")).toHaveTextContent(
      "No subagents are running.",
    )

    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("subagent-status-panel")).not.toBeInTheDocument()
    expect(trigger).toHaveFocus()

    await user.click(trigger)
    expect(screen.getByTestId("subagent-status-panel")).toBeInTheDocument()
    await user.click(document.body)
    expect(screen.queryByTestId("subagent-status-panel")).not.toBeInTheDocument()
  })

  it("shows loading, an honest unavailable state with retry, and German copy", async () => {
    const retry = vi.fn(async () => true)
    const view = renderPanel(makeState({ status: "loading", jobs: [] }))
    expect(screen.getByTestId("subagent-status-loading")).toHaveTextContent(
      "Loading subagent status…",
    )
    view.rerender(
      wrap(<SubagentStatusPanel state={makeState({ status: "error" })} sessions={[parent, child]} />),
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Subagent status is unavailable right now.",
    )
    view.rerender(
      wrap(
        <SubagentStatusPanel
          state={makeState({ status: "error", retry })}
          sessions={[parent, child]}
        />,
      ),
    )
    await userEvent.setup().click(screen.getByTestId("subagent-status-retry"))
    expect(retry).toHaveBeenCalledTimes(1)
  })

  it("renders the Status panel in German", () => {
    renderPanel(
      makeState({ jobs: [], status: "ready" }),
      "de",
    )
    expect(screen.getByTestId("subagent-status-empty")).toHaveTextContent(
      "Es laufen keine Subagenten.",
    )
    expect(screen.getByRole("heading", { name: "Laufende Subagenten" })).toBeInTheDocument()
  })

  it("lists running subagents with thread links and keeps rows with a stale note", () => {
    renderPanel(
      makeState({
        jobs: [job(), job({ id: "job_done", status: "completed" })],
        stale: true,
      }),
    )
    expect(screen.getByTestId("subagent-status-stale")).toHaveTextContent(/may be out of date/)
    const rows = screen.getAllByTestId("subagent-status-row")
    expect(rows).toHaveLength(1)
    const row = rows[0] as HTMLElement
    expect(within(row).getByTestId("subagent-status-row-status")).toHaveTextContent("Running")
    const link = within(row).getByRole("link", { name: "Open thread: Check the figures" })
    expect(link).toHaveAttribute("href", "/c/ses_child")
    expect(within(row).getByRole("button", { name: "Stop Check the figures" })).toBeVisible()
    expect(within(row).queryByTestId("subagent-status-stop-note")).not.toBeInTheDocument()
  })

  it("announces nothing fake for a completed-only list and omits child-less jobs", () => {
    const childless = job({ id: "job_childless" })
    delete childless.childSessionID
    renderPanel(
      makeState({
        jobs: [job({ id: "job_done", status: "completed", finished: 2_500 }), childless],
      }),
    )
    expect(screen.getByTestId("subagent-status-empty")).toBeVisible()
    expect(screen.queryByTestId("subagent-status-row")).not.toBeInTheDocument()
  })
})

describe("SubagentStatus stop flow", () => {
  it("asks inline, restores focus on cancel, stops the child and settles after refresh", async () => {
    const user = userEvent.setup()
    const onRefresh = vi.fn()
    render(wrap(<StatusHarness initialJobs={[job()]} onRefresh={onRefresh} />))
    await user.click(screen.getByTestId("subagent-status-trigger"))
    const panel = screen.getByTestId("subagent-status-panel")
    const row = within(panel).getByTestId("subagent-status-row")

    await user.click(within(row).getByRole("button", { name: "Stop Check the figures" }))
    expect(within(row).getByTestId("subagent-status-stop-note")).toHaveTextContent(
      "Stop this subagent only",
    )
    expect(within(row).getByTestId("subagent-status-stop-note")).toHaveTextContent(
      "does not pause the chat or change any schedule",
    )
    const cancel = within(row).getByRole("button", {
      name: "Cancel stopping Check the figures",
    })
    await waitFor(() => expect(cancel).toHaveFocus())

    await user.click(cancel)
    const stop = within(row).getByRole("button", { name: "Stop Check the figures" })
    await waitFor(() => expect(stop).toHaveFocus())
    expect(mocks.interrupt).not.toHaveBeenCalled()

    await user.click(stop)
    await user.click(
      within(row).getByRole("button", { name: "Confirm stop of Check the figures" }),
    )
    await waitFor(() => expect(mocks.interrupt).toHaveBeenCalledWith("ses_child"))
    expect(onRefresh).toHaveBeenCalledTimes(1)
    await waitFor(() =>
      expect(within(panel).queryByTestId("subagent-status-row")).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId("subagent-status-notice")).toHaveTextContent(
      "Stopped: Check the figures.",
    )
    expect(screen.getByTestId("subagent-status-empty")).toBeVisible()
  })

  it("disables controls and announces while a stop is in flight, with no optimistic removal", async () => {
    const user = userEvent.setup()
    let release!: () => void
    mocks.interrupt.mockReturnValue(
      new Promise<void>((resolve) => {
        release = resolve
      }),
    )
    render(wrap(<StatusHarness initialJobs={[job()]} />))
    await user.click(screen.getByTestId("subagent-status-trigger"))
    const panel = screen.getByTestId("subagent-status-panel")
    const row = within(panel).getByTestId("subagent-status-row")
    await user.click(within(row).getByRole("button", { name: "Stop Check the figures" }))
    const confirm = within(row).getByRole("button", {
      name: "Confirm stop of Check the figures",
    })
    const cancel = within(row).getByRole("button", {
      name: "Cancel stopping Check the figures",
    })

    fireEvent.click(confirm)
    await waitFor(() =>
      expect(screen.getByTestId("subagent-status-notice")).toHaveTextContent(
        "Stopping Check the figures…",
      ),
    )
    expect(screen.getByTestId("subagent-status-notice")).toHaveFocus()
    expect(confirm).toBeDisabled()
    expect(cancel).toBeDisabled()
    expect(within(panel).getByTestId("subagent-status-row")).toBeVisible()

    await act(async () => {
      release()
    })
    await waitFor(() =>
      expect(within(panel).queryByTestId("subagent-status-row")).not.toBeInTheDocument(),
    )
    expect(screen.getByTestId("subagent-status-notice")).toHaveTextContent(
      "Stopped: Check the figures.",
    )
  })

  it("restores the confirmation and shows an alert when interrupt fails", async () => {
    const user = userEvent.setup()
    mocks.interrupt.mockRejectedValue(new Error("offline"))
    render(wrap(<StatusHarness initialJobs={[job()]} />))
    await user.click(screen.getByTestId("subagent-status-trigger"))
    const row = screen.getByTestId("subagent-status-row")
    await user.click(within(row).getByRole("button", { name: "Stop Check the figures" }))
    await user.click(
      within(row).getByRole("button", { name: "Confirm stop of Check the figures" }),
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The subagent could not be stopped: Check the figures.",
    )
    expect(screen.getByTestId("subagent-status-row")).toBeVisible()
    const confirm = within(row).getByRole("button", {
      name: "Confirm stop of Check the figures",
    })
    await waitFor(() => expect(confirm).toHaveFocus())
    expect(screen.getByTestId("subagent-status-notice")).toHaveTextContent("")
  })

  it("keeps the real row and reports a failed refresh after the stop was sent", async () => {
    const user = userEvent.setup()
    render(wrap(<StatusHarness initialJobs={[job()]} refreshResult={false} />))
    await user.click(screen.getByTestId("subagent-status-trigger"))
    const row = screen.getByTestId("subagent-status-row")
    await user.click(within(row).getByRole("button", { name: "Stop Check the figures" }))
    await user.click(
      within(row).getByRole("button", { name: "Confirm stop of Check the figures" }),
    )
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Stop was sent, but the subagent status could not be refreshed.",
    )
    expect(screen.getByTestId("subagent-status-row")).toBeVisible()
    expect(screen.getByTestId("subagent-status-row-status")).toHaveTextContent("Running")
    expect(screen.getByTestId("subagent-status-notice")).toHaveTextContent("")
  })

  it("keeps the row running and asks users to wait when the refresh has not settled yet", async () => {
    const user = userEvent.setup()
    render(wrap(<StatusHarness initialJobs={[job()]} settleOnRefresh={false} />))
    await user.click(screen.getByTestId("subagent-status-trigger"))
    const row = screen.getByTestId("subagent-status-row")
    await user.click(within(row).getByRole("button", { name: "Stop Check the figures" }))
    await user.click(
      within(row).getByRole("button", { name: "Confirm stop of Check the figures" }),
    )
    await waitFor(() => expect(mocks.interrupt).toHaveBeenCalledWith("ses_child"))
    expect(screen.getByTestId("subagent-status-row-status")).toHaveTextContent("Running")
    expect(screen.getByTestId("subagent-status-notice")).toHaveTextContent(
      "Stop requested for Check the figures; waiting for the host to settle the run.",
    )
    expect(screen.getByTestId("subagent-status-notice")).not.toHaveTextContent("Stopped:")
    expect(
      within(row).getByRole("button", { name: "Stop Check the figures" }),
    ).toHaveFocus()
  })
})

describe("SubagentStatus trigger island", () => {
  it("passes the localized label and 24/44 pt seats while keeping host semantics", () => {
    expect(subagentStatusTriggerSeat(false)).toBe(24)
    expect(subagentStatusTriggerSeat(true)).toBe(44)
    render(wrap(<SubagentStatus state={makeState({ jobs: [] })} sessions={[parent, child]} />))
    const trigger = screen.getByTestId("subagent-status-trigger")
    expect(trigger).toHaveClass("btn btn-ghost btn-xs relative group", "pointer-coarse:min-h-11")
    expect(trigger).toHaveTextContent("Status")
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    expect(trigger).toHaveAttribute("aria-expanded", "false")
    expect(trigger.getAttribute("aria-controls")).toBeTruthy()
    const surface = within(trigger).getByTestId("rune-surface")
    expect(surface.parentElement?.tagName).toBe("SPAN")
    expect(surface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(surface.parentElement?.className).toContain("pointer-events-none absolute inset-0 block group-hover:hidden")
    expect(surface).toHaveAttribute("data-rune-island", "openchat-subagent-status-trigger")
    expect(surface.className).toBe("h-full w-full")
    expect(seen.at(-1)).toEqual({
      island: "openchat-subagent-status-trigger",
      props: { labelText: "Status", seat: subagentStatusTriggerSeat(false) },
    })
  })
})
