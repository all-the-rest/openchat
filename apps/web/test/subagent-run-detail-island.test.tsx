import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SubagentRunRow, subagentRunDetailSeat } from "../src/chat/SubagentRunRow"
import { formatWhen } from "../src/tasks/format"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

// jsdom has no wasm: record the island contract while the React host keeps the
// accessible/visible toggle, badge, times fallback, paragraph and thread link.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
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

function runOf(overrides: Partial<BackgroundJob> = {}) {
  const entry = job(overrides)
  return {
    job: entry,
    childSessionID: entry.childSessionID ?? "ses_child",
    childTitle: "Check the figures",
  }
}

function renderRow(locale: "en" | "de", overrides: Partial<BackgroundJob> = {}) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        <MemoryRouter>
          <ul>
            <SubagentRunRow run={runOf(overrides)} now={3_000} />
          </ul>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

const BODY_EN =
  "The result and replies stay in the subagent's conversation — open the thread to read them."
const BODY_DE =
  "Ergebnis und Antworten bleiben im Gespräch des Subagenten — öffne den Thread, um sie zu lesen."

beforeEach(() => {
  seen.length = 0
})

describe("subagent run detail island (#165, #261)", () => {
  it("computes exact host seats for real en/de running and finished copy, floor and cap", () => {
    const enStarted = `Started: ${formatWhen(1_000, "en")}`
    const enFinished = `Finished: ${formatWhen(3_000, "en")}`
    const deStarted = `Gestartet: ${formatWhen(1_000, "de")}`
    const deFinished = `Beendet: ${formatWhen(3_000, "de")}`
    // 264 pt narrow column: 30 times columns, 28 body columns,
    // 17 pt times line + 8 pt gap-2 + 20 pt body line, 45..=320 pt.
    expect(subagentRunDetailSeat(enStarted, "", BODY_EN)).toBe(105)
    expect(subagentRunDetailSeat(enStarted, enFinished, BODY_EN)).toBe(139)
    expect(subagentRunDetailSeat(deStarted, "", BODY_DE)).toBe(105)
    expect(subagentRunDetailSeat(deStarted, deFinished, BODY_DE)).toBe(122)
    expect(subagentRunDetailSeat("Started: now", "", "Result in thread.")).toBe(45)
    expect(subagentRunDetailSeat(enStarted, "", "x".repeat(4_000))).toBe(320)
    expect(subagentRunDetailSeat("x".repeat(4_000), "x".repeat(4_000), BODY_EN)).toBe(320)
    expect(subagentRunDetailSeat("x".repeat(31), "", "x".repeat(29))).toBe(82)
  })

  it("passes strict props for a running row and keeps toggle, badge, fallback and link", async () => {
    const user = userEvent.setup()
    renderRow("en")
    const toggle = screen.getByRole("button", {
      name: "Subagent run: Check the figures, Running",
    })
    expect(toggle).toHaveAttribute("aria-expanded", "false")
    expect(screen.getByTestId("subagent-run-status")).toHaveTextContent("Running")
    expect(seen).toContainEqual({
      island: "openchat-subagent-status-badge",
      props: { statusText: "Running", seat: 20 },
    })

    await user.click(toggle)
    const detail = screen.getByTestId("subagent-run-detail")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    expect(toggle.getAttribute("aria-controls")).toBe(detail.id)
    expect(within(detail).getByText(`Started: ${formatWhen(1_000, "en")}`)).toBeInTheDocument()
    expect(within(detail).queryByText(/Finished:/)).not.toBeInTheDocument()
    expect(within(detail).getByText(BODY_EN).tagName).toBe("P")

    const startedText = `Started: ${formatWhen(1_000, "en")}`
    expect(seen).toContainEqual({
      island: "openchat-subagent-run-detail",
      props: { startedText, finishedText: "", bodyText: BODY_EN, seat: 105 },
    })

    // Only times + paragraph sit inside the relative seated overlay.
    const wrapper = within(detail).getByText(startedText).parentElement!.parentElement!
    expect(wrapper).toHaveClass("relative", "flex", "flex-col", "gap-2")
    expect(wrapper.getAttribute("style")).toContain("--subagent-run-detail-seat: 105px")
    expect(wrapper).toHaveStyle({ height: "105px" })
    const layer = wrapper.querySelector('[aria-hidden="true"]')
    expect(layer).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(layer?.querySelector('[data-rune-island="openchat-subagent-run-detail"]'))
      .toHaveClass("h-[var(--subagent-run-detail-seat)]", "w-full")
    expect(wrapper.contains(within(detail).getByText(BODY_EN))).toBe(true)

    // The open-thread link stays host DOM outside the island overlay.
    const link = within(detail).getByRole("link", { name: "Open thread: Check the figures" })
    expect(link).toHaveAttribute("href", "/c/ses_child")
    expect(wrapper.contains(link)).toBe(false)
    expect(detail).toHaveClass("mt-2", "flex", "flex-col", "gap-2")
  })

  it("passes finished times and localized German copy with the right seats", async () => {
    const user = userEvent.setup()
    renderRow("de", { status: "completed", finished: 3_000 })
    const toggle = screen.getByRole("button", {
      name: "Subagenten-Lauf: Check the figures, Fertig",
    })
    expect(screen.getByTestId("subagent-run-duration")).toBeInTheDocument()
    await user.click(toggle)
    const detail = screen.getByTestId("subagent-run-detail")
    const startedText = `Gestartet: ${formatWhen(1_000, "de")}`
    const finishedText = `Beendet: ${formatWhen(3_000, "de")}`
    expect(within(detail).getByText(startedText)).toBeInTheDocument()
    expect(within(detail).getByText(finishedText)).toBeInTheDocument()
    expect(within(detail).getByText(BODY_DE)).toBeInTheDocument()
    expect(within(detail).getByRole("link", { name: "Thread öffnen: Check the figures" }))
      .toHaveAttribute("href", "/c/ses_child")
    expect(seen).toContainEqual({
      island: "openchat-subagent-run-detail",
      props: { startedText, finishedText, bodyText: BODY_DE, seat: 122 },
    })
  })

  it("passes the finished English seat and does not mount the island when collapsed", async () => {
    const user = userEvent.setup()
    renderRow("en", { status: "cancelled", finished: 3_000 })
    expect(seen.some((entry) => entry.island === "openchat-subagent-run-detail")).toBe(false)
    const toggle = screen.getByRole("button", {
      name: "Subagent run: Check the figures, Stopped",
    })
    await user.click(toggle)
    expect(seen).toContainEqual({
      island: "openchat-subagent-run-detail",
      props: {
        startedText: `Started: ${formatWhen(1_000, "en")}`,
        finishedText: `Finished: ${formatWhen(3_000, "en")}`,
        bodyText: BODY_EN,
        seat: 139,
      },
    })
    await user.click(toggle)
    expect(screen.queryByTestId("subagent-run-detail")).not.toBeInTheDocument()
  })
})
