import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  AGENTS_SETTINGS_HEADER_COPY_MAX_SEAT,
  AGENTS_SETTINGS_HEADER_COPY_MIN_SEAT,
  AgentsSettings,
  agentsSettingsHeaderCopySeat,
} from "../src/settings/AgentsSettings"
import { CATALOGUE } from "./model-fixtures"

const HARNESS_ISLAND = "openchat-agents-settings-header-copy"
const HINT_ISLAND = "openchat-agents-browser-default-hint-copy"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
  throwOnSet: false,
}))

// jsdom has no wasm: record the strict island contract and track mounted
// RuneSurface instances while the host DOM keeps the accessible copy/controls.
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
    const previous = harness.seen.find((seen) => seen.instance === instance.current)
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

vi.mock("../src/chat/completion", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/completion")>()
  return {
    ...actual,
    useCompletionOrNull: () => {
      const value = actual.useCompletionOrNull()
      if (!value || !harness.throwOnSet) return value
      return {
        ...value,
        setAgent: () => {
          throw new Error("storage unavailable")
        },
      }
    },
  }
})

const mocks = vi.hoisted(() => ({
  agents: vi.fn(),
  agentInstructions: vi.fn(),
  putAgentInstructions: vi.fn(),
  memorySettings: vi.fn(),
  setMemorySettings: vi.fn(),
  listRules: vi.fn(),
  createRule: vi.fn(),
  updateRule: vi.fn(),
  deleteRule: vi.fn(),
}))
vi.mock("../src/api/client", () => ({ api: mocks }))

const EN = {
  heading: "Agents",
  description: "Agents reported by the host, plus your personalization for them.",
  seat: 114,
}
const DE = {
  heading: "Agenten",
  description: "Vom Host gemeldete Agenten sowie Ihre Personalisierung dafür.",
  seat: 114,
}
const EN_HINT = "This choice applies only in this browser; the host keeps its own default agent."
const DE_HINT =
  "Diese Auswahl gilt nur in diesem Browser; der Host behält seinen eigenen Standard-Agenten."

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderAgents(locale: "en" | "de" = "en", withSwitch = false, hash = "") {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <CompletionProvider catalogue={CATALOGUE}>
        <MemoryRouter initialEntries={[`/settings/agents${hash}`]}>
          <AgentsSettings />
        </MemoryRouter>
      </CompletionProvider>
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === HARNESS_ISLAND)
}

function hintIsland() {
  return harness.seen.filter((entry) => entry.island === HINT_ISLAND)
}

function copyOverlay() {
  const heading = screen.getByRole("heading", { name: EN.heading, level: 2 })
  return heading.parentElement!.querySelector('[aria-hidden="true"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
  harness.throwOnSet = false
  Element.prototype.scrollIntoView = vi.fn()
  for (const fn of Object.values(mocks)) fn.mockReset()
  mocks.agents.mockResolvedValue([
    { id: "build", name: "Build", description: "Builds things" },
    { id: "plan", name: "Plan" },
  ])
  mocks.agentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
  mocks.putAgentInstructions.mockResolvedValue({ agent: "build", instructions: "" })
  mocks.memorySettings.mockResolvedValue({ sharedMemory: true })
  mocks.setMemorySettings.mockResolvedValue({ sharedMemory: true })
  mocks.listRules.mockResolvedValue([])
})

afterEach(() => {
  window.localStorage.clear()
  delete document.documentElement.dataset.motion
})

describe("agents settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 30*h + 4 + 20*d at 14 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(6)
    expect([...EN.description].length).toBe(64)
    expect([...DE.heading].length).toBe(7)
    expect([...DE.description].length).toBe(61)
    expect(agentsSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(agentsSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 30 + 4 + 20 = 54 pt, equal to the defensive floor.
    expect(AGENTS_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(54)
    expect(agentsSettingsHeaderCopySeat("x", "y")).toBe(54)
    expect(agentsSettingsHeaderCopySeat("", "")).toBe(54)
    expect(agentsSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(234)
    expect(agentsSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(agentsSettingsHeaderCopySeat("x".repeat(14 * 7), "y")).toBe(234)
    expect(agentsSettingsHeaderCopySeat("x".repeat(14 * 8), "y")).toBeNull()
    expect(AGENTS_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the host frame, live region, rows and W13 hint outside the overlay", async () => {
    renderAgents("en")
    expect(await screen.findAllByTestId("agent-row")).toHaveLength(2)

    const frame = screen.getByTestId("settings-agents")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const heading = withinFrameHeading(frame)
    expect(heading).toHaveClass("text-xl", "font-semibold", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass(
      "mt-1", "text-sm", "text-muted", "break-words",
    )

    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--agents-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--agents-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--agents-settings-header-copy-seat)]")
    expect(overlay?.querySelector(`[data-rune-island="${HARNESS_ISLAND}"]`))
      .toHaveClass("h-[var(--agents-settings-header-copy-seat)]", "w-full")

    const status = screen.getByTestId("agents-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    const rows = screen.getAllByTestId("agent-row")
    const hint = screen.getByText(EN_HINT, { selector: "p" })
    const approvals = screen.getByRole("link", { name: /Pending approvals/ })
    expect(approvals).toHaveAttribute("href", "/approvals")
    const memory = await screen.findByTestId("memory-settings")
    const instructions = await screen.findByTestId("instructions-editor")
    const rules = await screen.findByTestId("rules-editor")
    for (const element of [status, ...rows, hint, approvals, memory, instructions, rules]) {
      expect(copyBox.contains(element)).toBe(false)
      expect(overlay!.contains(element)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: HARNESS_ISLAND,
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
    // The Wave-13 hint island stays mounted with its own separate seat.
    expect(hintIsland()).toEqual([{
      instance: 2,
      island: HINT_ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])

    // Programmatic focus target and set-default button stay host-owned.
    heading.focus()
    expect(heading).toHaveFocus()
    await userEvent.setup().click(
      screen.getByRole("button", { name: /Use as default agent on this browser Plan/ }),
    )
    await waitFor(() => expect(status).toHaveTextContent("Default agent on this browser set to Plan."))
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ agent: "plan" })
    expect(document.querySelector(`[data-rune-island="${HARNESS_ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "1")
    expect(document.querySelector(`[data-rune-island="${HINT_ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "2")
  })

  it("passes German props with the exact 114 pt seat and updates both islands on a locale switch", async () => {
    const user = userEvent.setup()
    renderAgents("en", true)
    await screen.findAllByTestId("agent-row")
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 })).toBeVisible()
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--agents-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: HARNESS_ISLAND,
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
    expect(Object.keys(copyIsland().at(-1)!.props)).toEqual(["headingText", "descriptionText", "seat"])
    expect(hintIsland().at(-1)).toEqual({
      instance: 2,
      island: HINT_ISLAND,
      props: { hintText: DE_HINT, seat: 85 },
    })
  })

  it("keeps the failed-load alert, retry fallback and hash-gated focus outside the overlay", async () => {
    mocks.agents.mockRejectedValue(new Error("offline"))
    renderAgents("en")
    const alert = await screen.findByText("The agents could not be loaded.")
    expect(alert).toHaveAttribute("role", "alert")
    let overlay = copyOverlay()
    expect(overlay.contains(alert)).toBe(false)
    expect(overlay.contains(screen.getByTestId("agents-retry"))).toBe(false)

    mocks.agents.mockResolvedValue([
      { id: "build", name: "Build", description: "Builds things" },
      { id: "plan", name: "Plan" },
    ])
    await userEvent.setup().click(screen.getByTestId("agents-retry"))
    await screen.findAllByTestId("agent-row")
    overlay = copyOverlay()
    expect(overlay.contains(alert)).toBe(false)
    expect(screen.queryByTestId("agents-retry")).toBeNull()
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: HARNESS_ISLAND,
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps the #custom-rules deep link, clear-default flow and editors host-owned", async () => {
    const user = userEvent.setup()
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    window.localStorage.setItem(
      COMPLETION_STORAGE_KEY,
      JSON.stringify({ model: null, variant: null, agent: "plan" }),
    )
    renderAgents("en", false, "#custom-rules")
    await screen.findByTestId("rules-editor")
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Custom rules", level: 4 })).toHaveFocus(),
    )
    expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).not.toHaveFocus()
    expect((scroll.mock.instances as Element[]).some((el) => el.id === "custom-rules")).toBe(true)

    const clear = screen.getByTestId("agent-clear-default")
    expect(clear).toHaveAttribute("aria-label", "Use the host default instead: Plan")
    const overlay = copyOverlay()
    for (const el of [
      clear,
      screen.getByTestId("agents-status"),
      screen.getByTestId("memory-settings"),
      screen.getByTestId("instructions-editor"),
      screen.getByTestId("rules-editor"),
    ]) {
      expect(overlay.contains(el)).toBe(false)
    }

    await user.click(clear)
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}"))
      .toMatchObject({ agent: null })
    await waitFor(() => expect(screen.getByTestId("agents-status")).toHaveFocus())
    expect(screen.getByTestId("agents-status")).toHaveTextContent(
      "Default agent on this browser cleared.",
    )
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: HARNESS_ISLAND,
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("restores focus to the clear button on failure without remounting the island", async () => {
    const user = userEvent.setup()
    window.localStorage.setItem(
      COMPLETION_STORAGE_KEY,
      JSON.stringify({ model: null, variant: null, agent: "plan" }),
    )
    harness.throwOnSet = true
    renderAgents("en")
    await screen.findAllByTestId("agent-row")
    const clear = screen.getByRole("button", { name: /Use the host default instead: Plan/ })
    await user.click(clear)
    await waitFor(() => expect(clear).toHaveFocus())
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: HARNESS_ISLAND,
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the header island above the cap while W13 hint stays", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "settings.agentsDescription": oversized } })
    try {
      expect(agentsSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderAgents("en")
      await screen.findAllByTestId("agent-row")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      const copyBox = screen.getByRole("heading", { name: EN.heading, level: 2 }).parentElement!
      expect(copyBox).not.toHaveClass("relative", "min-h-[var(--agents-settings-header-copy-seat)]")
      expect(copyBox.style.getPropertyValue("--agents-settings-header-copy-seat")).toBe("0px")
      expect(copyBox.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(document.querySelector(`[data-rune-island="${HARNESS_ISLAND}"]`)).toBeNull()
      expect(copyIsland()).toEqual([])
      expect(hintIsland()).toEqual([{
        instance: 1,
        island: HINT_ISLAND,
        props: { hintText: EN_HINT, seat: 68 },
      }])
    } finally {
      i18n.load({ en: { "settings.agentsDescription": EN.description } })
    }
  })
})

function withinFrameHeading(frame: HTMLElement) {
  return within(frame).getByRole("heading", { name: EN.heading, level: 2 })
}
