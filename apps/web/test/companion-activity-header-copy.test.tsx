import type { BackgroundJob, Companion, SessionInfo } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  CompanionActivityControl,
  companionActivityHeaderCopySeat,
} from "../src/companion/CompanionActivityControl"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"

const harness = vi.hoisted(() => ({
  activity: {
    jobs: [] as BackgroundJob[],
    status: "ready" as "loading" | "ready" | "error",
    stale: false,
    refresh: vi.fn(async () => {}),
    retry: vi.fn(),
  },
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

vi.mock("../src/api/client", () => ({
  api: { jobs: vi.fn() },
  ApiError: class ApiError extends Error {},
}))

vi.mock("../src/companion/useCompanionActivity", () => ({
  useCompanionActivity: () => harness.activity,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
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
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const last = harness.seen[harness.seen.length - 1]
    if (!last || JSON.stringify(last) !== JSON.stringify(entry)) harness.seen.push(entry)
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

const HEADING_EN = "Activity"
const HEADING_DE = "Aktivität"
const SCOPED_EN = "Activity for Mia."
const SCOPED_DE = "Aktivität von Mia."
const WORKSPACE_EN = "No activity belongs to Mia; showing all workspace activity."
const WORKSPACE_DE = "Keine Aktivität von Mia; alle Aktivitäten des Arbeitsbereichs werden angezeigt."
const LONG_NAME = "X".repeat(80)
const SCOPED_EN_LONG = `Activity for ${LONG_NAME}.`
const SCOPED_DE_LONG = `Aktivität von ${LONG_NAME}.`
const WORKSPACE_EN_LONG = `No activity belongs to ${LONG_NAME}; showing all workspace activity.`
const WORKSPACE_DE_LONG = `Keine Aktivität von ${LONG_NAME}; alle Aktivitäten des Arbeitsbereichs werden angezeigt.`

function companion(displayName = "Mia"): Companion {
  return {
    id: "c1",
    agentID: "general",
    sessionID: "ses_companion",
    displayName,
    createdAt: "2026-12-17T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
  }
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

const SESSIONS = [companionSession, childSession, otherSession]

function tree(name = "Mia", withSwitch = false) {
  return (
    <I18nProvider initialLocale="en">
      <MemoryRouter>
        {withSwitch ? <LocaleSwitch /> : null}
        <CompanionActivityControl
          companion={companion(name)}
          sessions={SESSIONS}
          triggerClassName="btn btn-ghost btn-sm btn-square"
        />
      </MemoryRouter>
    </I18nProvider>
  )
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

async function openPopover() {
  const user = userEvent.setup()
  await user.click(await screen.findByTestId("companion-header-activity"))
  return { user, panel: await screen.findByTestId("companion-activity") }
}

beforeEach(() => {
  harness.activity = {
    jobs: [],
    status: "ready",
    stale: false,
    refresh: vi.fn(async () => {}),
    retry: vi.fn(),
  }
  harness.seen.length = 0
  harness.nextInstance = 0
})

describe("companion activity header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de scope variants, the floor and the cap", () => {
    // 20 pt per text-sm heading line at 18 columns, no margin, plus 17 pt per
    // text-xs scope line at 22 columns in the 232 pt narrowest copy column.
    expect(companionActivityHeaderCopySeat(HEADING_EN, null)).toBe(20)
    expect(companionActivityHeaderCopySeat(HEADING_DE, null)).toBe(20)
    expect(companionActivityHeaderCopySeat(HEADING_EN, SCOPED_EN)).toBe(37)
    expect(companionActivityHeaderCopySeat(HEADING_DE, SCOPED_DE)).toBe(37)
    expect(companionActivityHeaderCopySeat(HEADING_EN, WORKSPACE_EN)).toBe(71)
    expect(companionActivityHeaderCopySeat(HEADING_DE, WORKSPACE_DE)).toBe(88)
    // 80-code-point user display name stays under the 220 pt canvas cap.
    expect(companionActivityHeaderCopySeat(HEADING_EN, SCOPED_EN_LONG)).toBe(105)
    expect(companionActivityHeaderCopySeat(HEADING_DE, SCOPED_DE_LONG)).toBe(105)
    expect(companionActivityHeaderCopySeat(HEADING_EN, WORKSPACE_EN_LONG)).toBe(139)
    expect(companionActivityHeaderCopySeat(HEADING_DE, WORKSPACE_DE_LONG)).toBe(156)
    // Floor and cap.
    expect(companionActivityHeaderCopySeat("x", null)).toBe(20)
    expect(companionActivityHeaderCopySeat("", null)).toBe(20)
    expect(companionActivityHeaderCopySeat("x", "x".repeat(22 * 11))).toBe(207)
    expect(companionActivityHeaderCopySeat("x", "x".repeat(22 * 12))).toBeNull()
    expect(companionActivityHeaderCopySeat("x".repeat(18 * 10), null)).toBe(200)
    expect(companionActivityHeaderCopySeat("x".repeat(18 * 12), null)).toBeNull()
    expect(companionActivityHeaderCopySeat("x".repeat(18 * 9), "x".repeat(22 * 4))).toBeNull()
  })

  it("toggles scope from null to scoped to workspace on the SAME mounted island", async () => {
    const view = render(tree())
    await openPopover()

    // No jobs: no scope note, but `scopeText` is always present as null.
    expect(screen.queryByTestId("companion-activity-scope")).toBeNull()
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-island", "openchat-companion-activity-header-copy")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(harness.seen).toEqual([{
      instance: 1,
      island: "openchat-companion-activity-header-copy",
      props: { headingText: HEADING_EN, scopeText: null, seat: 20 },
    }])

    // A job in the Companion's subtree adds the scoped note on the same mount.
    harness.activity.jobs = [job(), job({ id: "job_child", sessionID: childSession.id })]
    view.rerender(tree())
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(SCOPED_EN)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: HEADING_EN, level: 3 }).parentElement as HTMLElement)
      .toHaveStyle({ "--companion-activity-header-copy-seat": "37px" })

    // Only unrelated jobs: workspace fallback note, still the same mount.
    harness.activity.jobs = [job({ id: "job_other", sessionID: otherSession.id })]
    view.rerender(tree())
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(WORKSPACE_EN)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: HEADING_EN, level: 3 }).parentElement as HTMLElement)
      .toHaveStyle({ "--companion-activity-header-copy-seat": "71px" })

    expect(harness.seen).toEqual([
      { instance: 1, island: "openchat-companion-activity-header-copy", props: {
        headingText: HEADING_EN, scopeText: null, seat: 20,
      } },
      { instance: 1, island: "openchat-companion-activity-header-copy", props: {
        headingText: HEADING_EN, scopeText: SCOPED_EN, seat: 37,
      } },
      { instance: 1, island: "openchat-companion-activity-header-copy", props: {
        headingText: HEADING_EN, scopeText: WORKSPACE_EN, seat: 71,
      } },
    ])
    // No companion id, session ids or job rows ever reach the island.
    for (const entry of harness.seen) {
      expect(Object.keys(entry.props).sort()).toEqual(["headingText", "scopeText", "seat"])
    }
  })

  it("updates localized props on the same island when the locale changes", async () => {
    const view = render(tree("Mia", true))
    harness.activity.jobs = [job({ id: "job_other", sessionID: otherSession.id })]
    view.rerender(tree("Mia", true))
    await openPopover()
    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-companion-activity-header-copy",
      props: { headingText: HEADING_EN, scopeText: WORKSPACE_EN, seat: 71 },
    })

    // Keyboard activation keeps the popover open (a pointer press outside the
    // panel would legitimately close it).
    const user = userEvent.setup()
    const switchButton = screen.getByTestId("switch-locale")
    switchButton.focus()
    await user.keyboard("{Enter}")
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    expect(screen.getByRole("heading", { name: HEADING_DE, level: 3 })).toBeVisible()
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(WORKSPACE_DE)
    expect(harness.seen.at(-1)).toEqual({
      instance: 1,
      island: "openchat-companion-activity-header-copy",
      props: { headingText: HEADING_DE, scopeText: WORKSPACE_DE, seat: 88 },
    })
  })

  it("passes an 80-char display name safely and omits the island above the cap", async () => {
    harness.activity.jobs = [job({ id: "job_other", sessionID: otherSession.id })]
    const view = render(tree(LONG_NAME))
    await openPopover()
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(WORKSPACE_EN_LONG)
    expect(harness.seen.at(-1)?.props).toEqual({
      headingText: HEADING_EN, scopeText: WORKSPACE_EN_LONG, seat: 139,
    })
    // Re-render in German with the same long name: 156 pt seat, still mounted.
    view.unmount()
    const deView = render(
      <I18nProvider initialLocale="de">
        <MemoryRouter>
          <CompanionActivityControl
            companion={companion(LONG_NAME)}
            sessions={SESSIONS}
            triggerClassName="btn btn-ghost btn-sm btn-square"
          />
        </MemoryRouter>
      </I18nProvider>,
    )
    await openPopover()
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(WORKSPACE_DE_LONG)
    expect(harness.seen.at(-1)?.props).toEqual({
      headingText: HEADING_DE, scopeText: WORKSPACE_DE_LONG, seat: 156,
    })
    deView.unmount()

    // An oversized localized scope note keeps visible DOM copy and no island.
    const i18n = getI18n("de")
    const oversized = "x".repeat(22 * 12)
    i18n.load({ de: { "companion.activity.workspace": oversized } })
    try {
      expect(companionActivityHeaderCopySeat(HEADING_DE, oversized)).toBeNull()
      harness.seen.length = 0
      render(
        <I18nProvider initialLocale="de">
          <MemoryRouter>
            <CompanionActivityControl
              companion={companion(LONG_NAME)}
              sessions={SESSIONS}
              triggerClassName="btn btn-ghost btn-sm btn-square"
            />
          </MemoryRouter>
        </I18nProvider>,
      )
      await openPopover()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(screen.getByTestId("companion-activity-scope")).toBeVisible()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(harness.seen).toEqual([])
    } finally {
      i18n.load({ de: { "companion.activity.workspace": WORKSPACE_DE } })
    }
  })

  it("covers only the left copy column, never the close button or ActivityList", async () => {
    harness.activity.jobs = [job()]
    render(tree())
    const { panel } = await openPopover()
    expect(panel).toHaveAttribute("role", "dialog")
    expect(panel).toHaveAttribute("aria-modal", "false")
    expect(panel.getAttribute("aria-labelledby")).toBeTruthy()
    const heading = screen.getByRole("heading", { name: HEADING_EN, level: 3 })
    expect(panel.getAttribute("aria-labelledby")).toBe(heading.id)
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-w-0", "min-h-[var(--companion-activity-header-copy-seat)]")
    expect(copyBox).toHaveStyle({ "--companion-activity-header-copy-seat": "37px" })
    expect(screen.getByTestId("companion-activity-scope")).toHaveTextContent(SCOPED_EN)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "start-0", "top-0", "w-full",
      "h-[var(--companion-activity-header-copy-seat)]",
    )
    expect(overlay?.querySelector('[data-rune-island="openchat-companion-activity-header-copy"]'))
      .toBeInTheDocument()
    const close = screen.getByTestId("companion-activity-close")
    const listRegion = panel.querySelector<HTMLElement>(".mt-2.min-h-0.overflow-y-auto")!
    expect(copyBox.contains(close)).toBe(false)
    expect(copyBox.contains(listRegion)).toBe(false)
    expect(within(listRegion).getByTestId("tasks-job")).toHaveTextContent("Build docs")
    await waitFor(() => expect(panel).toHaveFocus())
  })

  it("keeps close-button and Escape focus restoration host-owned", async () => {
    render(tree())
    const { user } = await openPopover()
    const trigger = screen.getByTestId("companion-header-activity")
    expect(trigger).toHaveAttribute("aria-expanded", "true")
    expect(screen.getByTestId("companion-activity")).toHaveFocus()

    await user.click(screen.getByTestId("companion-activity-close"))
    await waitFor(() => expect(screen.queryByTestId("companion-activity")).toBeNull())
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")

    // Reopening mounts a fresh island instance for the popover.
    await user.click(trigger)
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "2")
    await user.keyboard("{Escape}")
    await waitFor(() => expect(screen.queryByTestId("companion-activity")).toBeNull())
    expect(trigger).toHaveFocus()
    expect(trigger).toHaveAttribute("aria-expanded", "false")
  })
})
