import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { BackgroundJob, SessionInfo } from "@openchat/contracts"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  SUBAGENT_RUN_LIST_HEADING_COPY_MAX_SEAT,
  SUBAGENT_RUN_LIST_HEADING_COPY_MIN_SEAT,
  SubagentRunList,
  subagentRunListHeadingCopySeat,
} from "../src/chat/SubagentRunList"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const ISLAND = "openchat-subagent-run-list-heading-copy"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible heading/rows.
// Rust tests cover visuals, AA inks and a11y hiding.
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

const EN_HEADING = "SUBAGENT RUNS"
const DE_HEADING = "SUBAGENTEN-LÄUFE"

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderList(
  jobs: BackgroundJob[],
  options: { locale?: "en" | "de"; withSwitch?: boolean } = {},
) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={options.locale ?? "en"}>
        {options.withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter>
          <SubagentRunList jobs={jobs} sessions={[parent, child]} sessionID="ses_parent" now={3_000} />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function headingParts() {
  const section = screen.getByTestId("subagent-runs")
  const heading = within(section).getByRole("heading", { level: 3 })
  return { section, heading, wrapper: heading.parentElement as HTMLElement }
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = {}
})

describe("subagent run list heading copy island (#165, #261)", () => {
  it("computes exact host seats for uppercased en/de, the floor and the cap", () => {
    // 17*lines over 22 conservative code-point columns on the 288 pt column.
    expect([...EN_HEADING].length).toBe(13)
    expect([...DE_HEADING].length).toBe(16)
    expect(subagentRunListHeadingCopySeat(EN_HEADING)).toBe(17)
    expect(subagentRunListHeadingCopySeat(DE_HEADING)).toBe(17)
    expect(SUBAGENT_RUN_LIST_HEADING_COPY_MIN_SEAT).toBe(17)
    expect(SUBAGENT_RUN_LIST_HEADING_COPY_MAX_SEAT).toBe(120)
    expect(subagentRunListHeadingCopySeat("x")).toBe(17)
    expect(subagentRunListHeadingCopySeat("")).toBe(17)
    expect(subagentRunListHeadingCopySeat("x".repeat(22 * 7))).toBe(119)
    expect(subagentRunListHeadingCopySeat("x".repeat(22 * 7 + 1))).toBeNull()
    expect(subagentRunListHeadingCopySeat("x".repeat(1_000))).toBeNull()
    expect(subagentRunListHeadingCopySeat("界".repeat(400))).toBeNull()
  })

  it("passes the uppercased prop, resolves aria-labelledby on the host h3 and confines the overlay", async () => {
    const user = userEvent.setup()
    renderList([job()])

    const { section, heading, wrapper } = headingParts()
    expect(section).toHaveClass("flex", "flex-col", "gap-2")
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id)
    expect(heading.id).toBeTruthy()
    expect(heading).toHaveTextContent("Subagent runs")
    expect(heading).toHaveClass(
      "text-xs", "font-semibold", "whitespace-nowrap", "text-muted", "uppercase", "break-words",
    )
    expect(wrapper.parentElement).toBe(section)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--subagent-run-list-heading-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--subagent-run-list-heading-copy-seat")).toBe("17px")

    const overlay = wrapper.querySelector('[aria-hidden="true"]')!
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--subagent-run-list-heading-copy-seat)]",
    )
    expect(overlay.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--subagent-run-list-heading-copy-seat)]", "w-full")

    // The 8 pt gap-2 and dynamic run rows stay host DOM outside the overlay.
    const toggle = screen.getByRole("button", { name: "Subagent run: Check the figures, Running" })
    const status = screen.getByTestId("subagent-run-status")
    const duration = screen.getByTestId("subagent-run-duration")
    for (const hostEl of [toggle, status, duration]) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay.contains(hostEl)).toBe(false)
    }
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { headingText: EN_HEADING, seat: 17 },
    }])
    expect(Object.keys(copyIsland()[0]!.props)).toEqual(["headingText", "seat"])

    // Focus/keyboard flow on the host run row is unchanged.
    toggle.focus()
    await user.keyboard("{Enter}")
    expect(toggle).toHaveAttribute("aria-expanded", "true")
    const detail = screen.getByTestId("subagent-run-detail")
    const open = within(detail).getByRole("link", { name: "Open thread: Check the figures" })
    expect(open).toHaveAttribute("href", "/c/ses_child")
    for (const hostEl of [detail, open]) {
      expect(overlay.contains(hostEl)).toBe(false)
    }
  })

  it("passes German uppercase props with Ä and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderList([job()], { withSwitch: true })
    expect(copyIsland().at(-1)?.props).toEqual({ headingText: EN_HEADING, seat: 17 })

    await user.click(screen.getByTestId("switch-locale"))
    const { section, heading, wrapper } = headingParts()
    expect(heading).toHaveTextContent("Subagenten-Läufe")
    expect(section.getAttribute("aria-labelledby")).toBe(heading.id)
    expect(wrapper.style.getPropertyValue("--subagent-run-list-heading-copy-seat")).toBe("17px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "1")
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: ISLAND,
      props: { headingText: DE_HEADING, seat: 17 },
    })
  })

  it("mounts no island when there are no matching subagent runs", () => {
    const empty = renderList([])
    expect(screen.queryByTestId("subagent-runs")).toBeNull()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(copyIsland()).toEqual([])
    empty.unmount()

    renderList([job({ childSessionID: "ses_unrelated" })])
    expect(screen.queryByTestId("subagent-runs")).toBeNull()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(copyIsland()).toEqual([])
  })

  it("omits the island above the cap and keeps the visible break-words DOM heading", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(22 * 7 + 1)
    i18n.load({ en: { "chat.subagents.sectionLabel": oversized } })
    try {
      expect(subagentRunListHeadingCopySeat(oversized.toUpperCase())).toBeNull()
      renderList([job()])
      const { heading, wrapper } = headingParts()
      expect(heading).toHaveTextContent(oversized)
      expect(heading).toHaveClass("break-words")
      expect(wrapper).not.toHaveClass("relative", "min-h-[var(--subagent-run-list-heading-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--subagent-run-list-heading-copy-seat")).toBe("0px")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
      expect(copyIsland()).toEqual([])
      expect(screen.getByRole("button", { name: "Subagent run: Check the figures, Running" }))
        .toBeInTheDocument()
    } finally {
      i18n.load({ en: { "chat.subagents.sectionLabel": "Subagent runs" } })
    }
  })
})
