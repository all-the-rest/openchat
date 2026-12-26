import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef, type ReactNode } from "react"
import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SubagentStatus } from "../src/chat/SubagentStatus"
import {
  SUBAGENT_STATUS_HEADING_COPY_MAX_SEAT,
  SUBAGENT_STATUS_HEADING_COPY_MIN_SEAT,
  SubagentStatusPanel,
  subagentStatusHeadingCopySeat,
} from "../src/chat/SubagentStatusPanel"
import type { SubagentRunsValue } from "../src/chat/useSubagentRuns"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const ISLAND = "openchat-subagent-status-heading-copy"

const mocks = vi.hoisted(() => ({
  interrupt: vi.fn(async (_sessionID: string): Promise<void> => undefined),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible heading,
// dialog shell and interactive rows. Rust tests cover visuals, AA inks and
// a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) {
      harness.nextInstance[island] = (harness.nextInstance[island] ?? 0) + 1
      instance.current = harness.nextInstance[island]
    }
    const entry = { instance: instance.current, island, props }
    const previous = harness.seen.find(
      (seen) => seen.instance === instance.current && seen.island === island,
    )
    if (!previous || JSON.stringify(previous.props) !== JSON.stringify(props)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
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

const EN_HEADING = "Running subagents"
const DE_HEADING = "Laufende Subagenten"

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function wrap(node: ReactNode, locale: "en" | "de" = "en", withSwitch = false) {
  return (
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        {withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter>{node}</MemoryRouter>
      </I18nProvider>
    </ThemeProvider>
  )
}

function renderPanel(
  state: SubagentRunsValue = makeState(),
  options: { locale?: "en" | "de"; withSwitch?: boolean } = {},
) {
  return render(
    wrap(
      <SubagentStatusPanel state={state} sessions={[parent, child]} />,
      options.locale ?? "en",
      options.withSwitch,
    ),
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function headingParts() {
  const content = screen.getByTestId("subagent-status-content")
  const heading = within(content).getByRole("heading", { level: 2 })
  return { content, heading, wrapper: heading.parentElement as HTMLElement }
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = {}
  mocks.interrupt.mockReset()
  mocks.interrupt.mockResolvedValue(undefined)
})

describe("subagent status heading copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 18 conservative code-point columns on the 262 pt column.
    expect([...EN_HEADING].length).toBe(17)
    expect([...DE_HEADING].length).toBe(19)
    expect(subagentStatusHeadingCopySeat(EN_HEADING)).toBe(20)
    expect(subagentStatusHeadingCopySeat(DE_HEADING)).toBe(40)
    expect(SUBAGENT_STATUS_HEADING_COPY_MIN_SEAT).toBe(20)
    expect(SUBAGENT_STATUS_HEADING_COPY_MAX_SEAT).toBe(120)
    expect(subagentStatusHeadingCopySeat("x")).toBe(20)
    expect(subagentStatusHeadingCopySeat("")).toBe(20)
    expect(subagentStatusHeadingCopySeat("x".repeat(18 * 6))).toBe(120)
    expect(subagentStatusHeadingCopySeat("x".repeat(18 * 6 + 1))).toBeNull()
    expect(subagentStatusHeadingCopySeat("x".repeat(1_000))).toBeNull()
    expect(subagentStatusHeadingCopySeat("界".repeat(400))).toBeNull()
  })

  it("passes strict props, confines the overlay to the h2 wrapper and keeps the dialog shell in React", async () => {
    const user = userEvent.setup()
    render(wrap(<SubagentStatus state={makeState()} sessions={[parent, child]} />))

    const trigger = screen.getByTestId("subagent-status-trigger")
    expect(trigger).toHaveAttribute("aria-haspopup", "dialog")
    await user.click(trigger)
    const panel = screen.getByRole("dialog", { name: "Subagent status" })
    expect(panel).toHaveFocus()

    const { content, heading, wrapper } = headingParts()
    expect(content).toHaveClass("flex", "flex-col", "gap-2")
    expect(panel.contains(content)).toBe(true)
    expect(heading).toHaveTextContent(EN_HEADING)
    expect(heading).toHaveClass("text-sm", "font-semibold", "break-words")
    expect(heading).not.toHaveAttribute("id")
    expect(wrapper.parentElement).toBe(content)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--subagent-status-heading-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--subagent-status-heading-copy-seat")).toBe("20px")

    const overlay = wrapper.querySelector('[aria-hidden="true"]')!
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--subagent-status-heading-copy-seat)]",
    )
    expect(overlay.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--subagent-status-heading-copy-seat)]", "w-full")

    // The 8 pt gap-2 and every interactive/status branch stay host DOM.
    const link = within(screen.getByTestId("subagent-status-row"))
      .getByRole("link", { name: "Open thread: Check the figures" })
    const stop = within(screen.getByTestId("subagent-status-row"))
      .getByRole("button", { name: "Stop Check the figures" })
    const notice = screen.getByTestId("subagent-status-notice")
    for (const hostEl of [content, link, stop, notice]) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay.contains(hostEl)).toBe(false)
    }
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { headingText: EN_HEADING, seat: 20 },
    }])
    expect(Object.keys(copyIsland()[0]!.props)).toEqual(["headingText", "seat"])

    // Escape and outside-click focus restore stay owned by SubagentStatus.tsx.
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("subagent-status-panel")).toBeNull()
    expect(trigger).toHaveFocus()
    await user.click(trigger)
    await user.click(document.body)
    expect(screen.queryByTestId("subagent-status-panel")).toBeNull()
  })

  it("passes German props with 40pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderPanel(makeState(), { withSwitch: true })
    expect(copyIsland().at(-1)?.props).toEqual({ headingText: EN_HEADING, seat: 20 })

    await user.click(screen.getByTestId("switch-locale"))
    const { heading, wrapper } = headingParts()
    expect(heading).toHaveTextContent("Laufende Subagenten")
    expect(wrapper.style.getPropertyValue("--subagent-status-heading-copy-seat")).toBe("40px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "1")
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: ISLAND,
      props: { headingText: DE_HEADING, seat: 40 },
    })
  })

  it("keeps stop/confirm/cancel focus flow and accessible live notice in React", async () => {
    const user = userEvent.setup()
    renderPanel()

    const stop = screen.getByTestId("subagent-status-stop")
    stop.focus()
    await user.keyboard("{Enter}")
    const cancel = screen.getByTestId("subagent-status-stop-cancel")
    await waitFor(() => expect(cancel).toHaveFocus())
    await user.keyboard("{Enter}")
    await waitFor(() => expect(screen.getByTestId("subagent-status-stop")).toHaveFocus())

    screen.getByTestId("subagent-status-stop").focus()
    await user.keyboard("{Enter}")
    const confirm = screen.getByTestId("subagent-status-stop-confirm")
    await user.click(confirm)
    await waitFor(() => expect(mocks.interrupt).toHaveBeenCalledWith("ses_child"))
    expect(await screen.findByTestId("subagent-status-notice"))
      .toHaveAttribute("role", "status")
    for (const testid of ["subagent-status-stop", "subagent-status-stop-cancel", "subagent-status-stop-confirm"]) {
      expect(headingParts().wrapper.contains(screen.queryByTestId(testid))).toBe(false)
    }
  })

  it("omits the island above the cap and keeps the visible break-words DOM heading", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(18 * 6 + 1)
    i18n.load({ en: { "chat.subagents.heading": oversized } })
    try {
      expect(subagentStatusHeadingCopySeat(oversized)).toBeNull()
      renderPanel()
      const { heading, wrapper } = headingParts()
      expect(heading).toHaveTextContent(oversized)
      expect(heading).toHaveClass("break-words")
      expect(wrapper).not.toHaveClass("relative", "min-h-[var(--subagent-status-heading-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--subagent-status-heading-copy-seat")).toBe("0px")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
      expect(copyIsland()).toEqual([])
      expect(screen.getByTestId("subagent-status-row")).toBeInTheDocument()
    } finally {
      i18n.load({ en: { "chat.subagents.heading": EN_HEADING } })
    }
  })
})
