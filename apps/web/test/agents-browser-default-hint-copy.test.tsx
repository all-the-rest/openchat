import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CompletionProvider, COMPLETION_STORAGE_KEY } from "../src/chat/completion"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  AGENTS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT,
  AGENTS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT,
  AgentsSettings,
  agentsBrowserDefaultHintCopySeat,
} from "../src/settings/AgentsSettings"
import { CATALOGUE } from "./model-fixtures"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: {} as Record<string, number>,
  throwOnSet: false,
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

const EN_HINT =
  "This choice applies only in this browser; the host keeps its own default agent."
const DE_HINT =
  "Diese Auswahl gilt nur in diesem Browser; der Host behält seinen eigenen Standard-Agenten."
const ISLAND = "openchat-agents-browser-default-hint-copy"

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

function hintIsland() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function hintSeatBox() {
  const hint = screen.getByText(EN_HINT, { selector: "p" })
  return { hint, wrapper: hint.parentElement as HTMLElement }
}

beforeEach(() => {
  window.localStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = {}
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
  delete document.documentElement.dataset.motion
})

describe("agents browser default hint copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*lines over 22 conservative code-point columns.
    expect([...EN_HINT].length).toBe(79)
    expect([...DE_HINT].length).toBe(90)
    expect(agentsBrowserDefaultHintCopySeat(EN_HINT)).toBe(68)
    expect(agentsBrowserDefaultHintCopySeat(DE_HINT)).toBe(85)
    expect(AGENTS_BROWSER_DEFAULT_HINT_COPY_MIN_SEAT).toBe(17)
    expect(AGENTS_BROWSER_DEFAULT_HINT_COPY_MAX_SEAT).toBe(160)
    expect(agentsBrowserDefaultHintCopySeat("x")).toBe(17)
    expect(agentsBrowserDefaultHintCopySeat("")).toBe(17)
    expect(agentsBrowserDefaultHintCopySeat("x".repeat(22 * 9))).toBe(153)
    expect(agentsBrowserDefaultHintCopySeat("x".repeat(22 * 10))).toBeNull()
    expect(agentsBrowserDefaultHintCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the single hint paragraph", async () => {
    renderAgents("en")
    expect(await screen.findAllByTestId("agent-row")).toHaveLength(2)

    const frame = screen.getByTestId("settings-agents")
    expect(frame).toHaveClass("flex", "flex-col", "gap-6")
    const { hint, wrapper } = hintSeatBox()
    expect(hint).toHaveTextContent(EN_HINT)
    expect(hint).toHaveClass("text-xs", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(frame)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--agents-browser-default-hint-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--agents-browser-default-hint-copy-seat")).toBe("68px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--agents-browser-default-hint-copy-seat)]",
    )
    expect(overlay?.querySelector('[data-rune-island="openchat-agents-browser-default-hint-copy"]'))
      .toHaveClass("h-[var(--agents-browser-default-hint-copy-seat)]", "w-full")

    // The 24 pt gaps on both sides keep every neighbour outside the overlay.
    const status = screen.getByTestId("agents-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    const approvals = screen.getByRole("link", { name: /Pending approvals/ })
    expect(approvals).toHaveAttribute("href", "/approvals")
    const memory = await screen.findByTestId("memory-settings")
    const rules = await screen.findByTestId("rules-editor")
    for (const hostEl of [status, approvals, memory, rules, frame.querySelector('[data-testid="agent-row"]')!]) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(hintIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("passes German props with the exact 85 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderAgents("en", true)
    await screen.findAllByTestId("agent-row")
    expect(hintIsland().at(-1)?.props).toEqual({ hintText: EN_HINT, seat: 68 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_HINT)).toHaveClass("text-xs", "text-muted", "break-words")
    expect(screen.getByText(DE_HINT).parentElement!.style
      .getPropertyValue("--agents-browser-default-hint-copy-seat")).toBe("85px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", "1")
    expect(hintIsland().at(-1)).toEqual({
      instance: 1,
      island: ISLAND,
      props: { hintText: DE_HINT, seat: 85 },
    })
    expect(Object.keys(hintIsland().at(-1)!.props)).toEqual(["hintText", "seat"])
  })

  it("keeps the agent set/clear focus lifecycle and clear button outside the overlay", async () => {
    const user = userEvent.setup()
    renderAgents("en")
    await screen.findAllByTestId("agent-row")
    await user.click(
      screen.getByRole("button", { name: /Use as default agent on this browser Plan/ }),
    )
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      agent: "plan",
    })
    const { wrapper } = hintSeatBox()
    const clear = screen.getByTestId("agent-clear-default")
    expect(clear).toHaveAttribute("aria-label", "Use the host default instead: Plan")
    expect(wrapper.contains(clear)).toBe(false)
    expect(wrapper.querySelector('[aria-hidden="true"]')!.contains(clear)).toBe(false)
    await waitFor(() => expect(screen.getByTestId("agents-status")).toHaveFocus())
    expect(screen.getByTestId("agents-status")).toHaveTextContent(
      "Default agent on this browser set to Plan.",
    )

    await user.click(clear)
    expect(JSON.parse(window.localStorage.getItem(COMPLETION_STORAGE_KEY) ?? "{}")).toMatchObject({
      agent: null,
    })
    await waitFor(() => expect(screen.getByTestId("agents-status")).toHaveFocus())
    expect(screen.getByTestId("agents-status")).toHaveTextContent(
      "Default agent on this browser cleared.",
    )
    expect(hintIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("restores focus to the clear button when clearing fails without remounting the island", async () => {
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
    expect(hintIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("keeps the #custom-rules deep-link focus and sibling islands host-owned", async () => {
    const scroll = vi.fn()
    Element.prototype.scrollIntoView = scroll
    renderAgents("en", false, "#custom-rules")
    await screen.findByTestId("rules-editor")
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Custom rules", level: 4 })).toHaveFocus(),
    )
    expect(screen.getByRole("heading", { name: "Agents", level: 2 })).not.toHaveFocus()
    expect((scroll.mock.instances as Element[]).some((el) => el.id === "custom-rules")).toBe(true)
    const { wrapper } = hintSeatBox()
    expect(wrapper.contains(screen.getByTestId("memory-settings"))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("rules-editor"))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("instructions-editor"))).toBe(false)
    expect(hintIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("keeps the loading/retry branch outside the overlay", async () => {
    // Persistent (not Once): the instructions editor reads the same catalogue.
    mocks.agents.mockRejectedValue(new Error("offline"))
    renderAgents("en")
    expect(await screen.findByText("The agents could not be loaded.")).toHaveAttribute("role", "alert")
    const retry = screen.getByTestId("agents-retry")
    expect(retry).toHaveClass("min-h-11")
    const { wrapper } = hintSeatBox()
    expect(wrapper.contains(retry)).toBe(false)
    expect(wrapper.querySelector('[aria-hidden="true"]')!.contains(retry)).toBe(false)
    mocks.agents.mockResolvedValue([
      { id: "build", name: "Build", description: "Builds things" },
      { id: "plan", name: "Plan" },
    ])
    await userEvent.setup().click(retry)
    await screen.findAllByTestId("agent-row")
    expect(screen.queryByTestId("agents-retry")).toBeNull()
    expect(hintIsland()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { hintText: EN_HINT, seat: 68 },
    }])
  })

  it("omits the island above the cap and keeps the visible break-words DOM hint", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(22 * 10)
    i18n.load({ en: { "settings.agentsBrowserDefaultHint": oversized } })
    try {
      expect(agentsBrowserDefaultHintCopySeat(oversized)).toBeNull()
      renderAgents("en")
      await screen.findAllByTestId("agent-row")
      expect(screen.getByText(oversized)).toHaveClass("text-xs", "text-muted", "break-words")
      const wrapper = screen.getByText(oversized).parentElement as HTMLElement
      expect(wrapper).not.toHaveClass("relative", "min-h-[var(--agents-browser-default-hint-copy-seat)]")
      expect(wrapper.style.getPropertyValue("--agents-browser-default-hint-copy-seat")).toBe("0px")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
      expect(hintIsland()).toEqual([])
    } finally {
      i18n.load({ en: { "settings.agentsBrowserDefaultHint": EN_HINT } })
    }
  })
})
