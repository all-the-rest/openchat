import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SubagentRunList } from "../src/chat/SubagentRunList"
import {
  SUBAGENT_POLL_INTERVAL_MS,
  runningSubagentRuns,
  selectSubagentRuns,
  subagentRunDuration,
  subagentRunTitle,
  subagentStatusKey,
  subagentStopSessionID,
  type SubagentRun,
} from "../src/chat/subagent-runs"
import { I18nProvider } from "../src/i18n/provider"
import { formatDuration } from "../src/lib/format"
import { ThemeProvider } from "../src/theme/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the island contract while the React host keeps the
// accessible/visible status text and its shrink-to-content badge box.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className="h-full w-full"
      />
    )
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

const otherChild: SessionInfo = {
  ...child,
  id: "ses_other_child",
  title: "Another chat's child",
  parentID: "ses_other_parent",
}

const orphan: SessionInfo = {
  ...child,
  id: "ses_orphan",
  title: "No loaded parent",
  parentID: "ses_missing_parent",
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

function runOf(overrides: Partial<BackgroundJob> = {}): SubagentRun {
  const entry = job(overrides)
  return {
    job: entry,
    childSessionID: entry.childSessionID ?? "ses_child",
    childTitle: "Check the figures",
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

function renderList(
  jobs: BackgroundJob[],
  options: { locale?: "en" | "de"; now?: number; sessions?: SessionInfo[] } = {},
) {
  return render(
    wrap(
      <SubagentRunList
        jobs={jobs}
        sessions={options.sessions ?? [parent, child, otherChild, orphan]}
        sessionID="ses_parent"
        now={options.now ?? 3_000}
      />,
      options.locale ?? "en",
    ),
  )
}

beforeEach(() => {
  vi.clearAllMocks()
  seen.length = 0
})

describe("subagent run selection", () => {
  it("requires a subagent job, a positive child id and a child row naming this chat as parent", () => {
    const shell = job({ id: "job_shell", kind: "shell" })
    const noChild = job({ id: "job_no_child" })
    delete noChild.childSessionID
    const emptyChild = job({ id: "job_empty_child", childSessionID: "" })
    const otherParent = job({ id: "job_other_parent", childSessionID: "ses_other_child" })
    const orphaned = job({ id: "job_orphan", childSessionID: "ses_orphan" })
    const later = job({ id: "job_later", started: 3_000 })
    const earlier = job({ id: "job_earlier", started: 1_000 })

    const runs = selectSubagentRuns(
      [shell, noChild, emptyChild, otherParent, orphaned, later, earlier],
      "ses_parent",
      [parent, child, otherChild, orphan],
    )
    expect(runs.map((entry) => entry.job.id)).toEqual(["job_earlier", "job_later"])
    expect(runs.every((entry) => entry.childSessionID === "ses_child")).toBe(true)
  })

  it("lists every running subagent with a positive child id in the Status panel data", () => {
    const noChild = job({ id: "job_no_child" })
    delete noChild.childSessionID
    const runs = runningSubagentRuns(
      [
        job({ id: "job_running", started: 2_000 }),
        job({ id: "job_done", status: "completed", finished: 2_500 }),
        job({ id: "job_error", status: "error" }),
        job({ id: "job_stopped", status: "cancelled" }),
        job({ id: "job_shell", kind: "shell" }),
        noChild,
        job({ id: "job_foreign_child", childSessionID: "ses_unloaded", started: 500 }),
      ],
      [parent, child, otherChild, orphan],
    )
    expect(runs.map((entry) => entry.job.id)).toEqual(["job_foreign_child", "job_running"])
    expect(subagentRunTitle(runs[0] as SubagentRun, "Subagent run")).toBe("Check the figures")
  })

  it("falls back from job title to child title to the localized generic label", () => {
    expect(subagentRunTitle(runOf({ title: "  Job title  " }), "Generic")).toBe("Job title")
    expect(subagentRunTitle(runOf({ title: "   " }), "Generic")).toBe("Check the figures")
    expect(
      subagentRunTitle(
        { ...runOf({ title: undefined }), childTitle: undefined },
        "Generic",
      ),
    ).toBe("Generic")
  })

  it("maps statuses to distinct subagent labels and an unknown fallback", () => {
    expect(subagentStatusKey("running")).toBe("chat.subagents.status.running")
    expect(subagentStatusKey("completed")).toBe("chat.subagents.status.completed")
    expect(subagentStatusKey("error")).toBe("chat.subagents.status.error")
    expect(subagentStatusKey("cancelled")).toBe("chat.subagents.status.cancelled")
    expect(subagentStatusKey("mystery")).toBe("chat.subagents.status.unknown")
  })

  it("only offers a stop target for running rows with a positive child id", () => {
    expect(subagentStopSessionID(runOf())).toBe("ses_child")
    expect(subagentStopSessionID(runOf({ status: "completed" }))).toBeUndefined()
    expect(subagentStopSessionID({ ...runOf(), childSessionID: "" })).toBeUndefined()
  })

  it("keeps terminal durations frozen and invents none without finished", () => {
    const done = job({ status: "completed", started: 1_000, finished: 3_000 })
    const frozen = subagentRunDuration(done, 9_000_000, "en")
    expect(frozen).toBe(formatDuration(1_000, 3_000, "en"))
    expect(subagentRunDuration(done, 50_000_000, "en")).toBe(frozen)
    expect(subagentRunDuration(job({ status: "cancelled", finished: 2_000 }), 9_000, "en")).toBe(
      formatDuration(1_000, 2_000, "en"),
    )
    expect(subagentRunDuration(job({ status: "error" }), 9_000, "en")).toBeNull()
    expect(subagentRunDuration(job({ status: "completed", finished: 2_500 }), 1, "en")).toBe(
      formatDuration(1_000,2_500, "en"),
    )
    expect(subagentRunDuration(job({ started: 1_000 }), 4_000, "en")).toBe(
      formatDuration(1_000, 4_000, "en"),
    )
    expect(subagentRunDuration(job({ started: 1_000 }), 7_000, "en")).toBe(
      formatDuration(1_000, 7_000, "en"),
    )
    expect(SUBAGENT_POLL_INTERVAL_MS).toBe(5_000)
  })
})

describe("SubagentRunList / SubagentRunRow", () => {
  it("shows the status word in the button name, expands by keyboard and links the thread", async () => {
    const user = userEvent.setup()
    renderList([job()])
    const toggle = screen.getByRole("button", {
      name: "Subagent run: Check the figures, Running",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("subagent-run-status")).toHaveTextContent("Running")
    expect(screen.getByTestId("subagent-run-duration")).toHaveTextContent(
      `Duration: ${formatDuration(1_000, 3_000, "en")}`,
    )

    toggle.focus()
    await user.keyboard("{Enter}")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    const detail = screen.getByTestId("subagent-run-detail")
    expect(detail).toHaveTextContent("The result and replies stay in the subagent's conversation")
    expect(within(detail).queryByText(/Started:/)).toBeInTheDocument()
    expect(within(detail).queryByText(/Finished:/)).not.toBeInTheDocument()
    const open = within(detail).getByRole("link", {
      name: "Open thread: Check the figures",
    })
    expect(open).toHaveAttribute("href", "/c/ses_child")
    expect(open).toHaveTextContent("Open thread")

    await user.keyboard(" ")
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.queryByTestId("subagent-run-detail")).not.toBeInTheDocument()
  })

  it("updates the status label and keeps completion duration stable across polls", () => {
    const view = renderList([job()], { now: 4_000 })
    expect(
      screen.getByRole("button", { name: "Subagent run: Check the figures, Running" }),
    ).toBeInTheDocument()
    expect(screen.getByTestId("subagent-run-duration")).toHaveTextContent(
      formatDuration(1_000, 4_000, "en"),
    )

    const completed = job({ status: "completed", finished: 3_500 })
    view.rerender(
      wrap(
        <SubagentRunList
          jobs={[completed]}
          sessions={[parent, child]}
          sessionID="ses_parent"
          now={10_000}
        />,
      ),
    )
    expect(
      screen.getByRole("button", { name: "Subagent run: Check the figures, Done" }),
    ).toBeInTheDocument()
    expect(screen.getByTestId("subagent-run-status")).toHaveTextContent("Done")
    expect(screen.getByTestId("subagent-run-duration")).toHaveTextContent(
      formatDuration(1_000, 3_500, "en"),
    )

    view.rerender(
      wrap(
        <SubagentRunList
          jobs={[{ ...completed, finished: 3_500 }]}
          sessions={[parent, child]}
          sessionID="ses_parent"
          now={99_000}
        />,
      ),
    )
    expect(screen.getByTestId("subagent-run-duration")).toHaveTextContent(
      formatDuration(1_000, 3_500, "en"),
    )

    view.rerender(
      wrap(
        <SubagentRunList
          jobs={[job({ status: "error", finished: 2_000 })]}
          sessions={[parent, child]}
          sessionID="ses_parent"
          now={99_000}
        />,
      ),
    )
    expect(
      screen.getByRole("button", { name: "Subagent run: Check the figures, Failed" }),
    ).toBeInTheDocument()
    view.rerender(
      wrap(
        <SubagentRunList
          jobs={[job({ status: "cancelled", finished: 2_000 })]}
          sessions={[parent, child]}
          sessionID="ses_parent"
          now={99_000}
        />,
      ),
    )
    expect(
      screen.getByRole("button", { name: "Subagent run: Check the figures, Stopped" }),
    ).toBeInTheDocument()
    expect(screen.getByTestId("subagent-run-status")).toHaveTextContent("Stopped")
  })

  it("renders German labels and accessible names from the catalogue", async () => {
    const user = userEvent.setup()
    renderList(
      [
        job({
          status: "cancelled",
          finished: 3_000,
          title: undefined,
        }),
      ],
      { locale: "de", now: 99_000 },
    )
    // Without a job title the child session title is the fallback.
    const toggle = screen.getByRole("button", {
      name: "Subagenten-Lauf: Check the figures, Gestoppt",
    })
    expect(toggle).toBeInTheDocument()
    expect(screen.getByTestId("subagent-run-status")).toHaveTextContent("Gestoppt")
    expect(screen.getByTestId("subagent-run-duration").textContent).toMatch(/^Dauer: /)
    expect(screen.getByRole("heading", { name: "Subagenten-Läufe" })).toBeInTheDocument()
    await user.click(toggle)
    expect(screen.getByTestId("subagent-run-detail")).toHaveTextContent(
      "Ergebnis und Antworten bleiben im Gespräch des Subagenten",
    )
    expect(screen.getByRole("link", { name: "Thread öffnen: Check the figures" })).toBeVisible()
  })

  it("renders nothing without a positively linked child and shows a generic fallback title", () => {
    const empty = renderList([job({ childSessionID: "ses_unrelated" })])
    expect(screen.queryByTestId("subagent-runs")).not.toBeInTheDocument()
    empty.unmount()

    renderList([job({ title: "  ", childSessionID: "ses_child" })], {
      sessions: [parent, { ...child, title: "" }],
    })
    expect(
      screen.getByRole("button", { name: "Subagent run: Subagent run, Running" }),
    ).toBeInTheDocument()
  })

  it("paints the status badge island with the localized string and exact 20 pt seat", () => {
    renderList([job()])
    const badge = screen.getByTestId("subagent-run-status")
    expect(badge.className).toContain("relative")
    const surface = within(badge).getByTestId("rune-surface")
    expect(surface).toHaveAttribute("data-rune-island", "openchat-subagent-status-badge")
    const layer = surface.parentElement
    expect(layer).toHaveAttribute("aria-hidden", "true")
    expect(layer?.className).toContain("pointer-events-none")
    expect(layer?.className).toContain("absolute")
    expect(layer?.className).toContain("inset-0")
    expect(seen).toContainEqual({
      island: "openchat-subagent-status-badge",
      props: { statusText: "Running", seat: 20 },
    })

    seen.length = 0
    renderList([job({ status: "cancelled" })], { locale: "de" })
    expect(seen).toContainEqual({
      island: "openchat-subagent-status-badge",
      props: { statusText: "Gestoppt", seat: 20 },
    })
  })
})
