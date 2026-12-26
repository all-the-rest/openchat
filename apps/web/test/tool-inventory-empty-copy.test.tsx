import { cleanup, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { ApproveMcpToolsRequest, McpServerTools, McpToolPolicy } from "@openchat/contracts"
import {
  TOOL_INVENTORY_EMPTY_COPY_MAX_SEAT,
  TOOL_INVENTORY_EMPTY_COPY_MIN_SEAT,
  ToolInventory,
  toolInventoryEmptyCopySeat,
} from "../src/apps/ToolInventory"
import type { ToolRunView } from "../src/apps/ToolInventory"
import type { ToolDiff } from "../src/apps/toolDiff"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { toolRowData } from "./apps-mock"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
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

const EN_EMPTY = "No tools are available for this server."
const DE_EMPTY = "Für diesen Server sind keine Werkzeuge verfügbar."
const ISLAND = "openchat-tool-inventory-empty-copy"
const REVIEW_ISLAND = "openchat-tools-review-copy"

const readFile = (overrides: Partial<McpToolPolicy> = {}) =>
  toolRowData({
    name: "read_file",
    description: "Read a workspace file.",
    classification: "read",
    enabled: true,
    mode: "allow",
    inputSchema: { type: "object", properties: { path: { type: "string" } } },
    ...overrides,
  })

const detail = (tools: McpToolPolicy[]): McpServerTools => ({
  name: "filesystem",
  status: "connected",
  protocolVersion: null,
  eventsCapable: false,
  disabled: false,
  description: null,
  tools,
})

const diffWithPending: ToolDiff = {
  added: [readFile({ name: "pending_tool", pending: true, approved: false })],
  changed: [],
  removed: [],
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

interface InventoryTree {
  locale?: "en" | "de"
  tools?: McpToolPolicy[]
  diff?: ToolDiff | null
  pendingTools?: McpToolPolicy[]
  busyAny?: boolean
  runStates?: Record<string, ToolRunView>
  withSwitch?: boolean
  onRefresh?: () => void
  onApprove?: (input: ApproveMcpToolsRequest, control: string) => void
}

function renderInventory({
  locale = "en",
  tools = [],
  diff = null,
  pendingTools = [],
  busyAny = false,
  runStates = {},
  withSwitch = false,
  onRefresh = vi.fn(),
  onApprove = vi.fn(),
}: InventoryTree = {}) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <div data-testid="apps-tools-panel" className="mt-2 flex flex-col gap-2">
        <p
          tabIndex={-1}
          role="status"
          aria-live="polite"
          data-testid="apps-tools-status"
          className="min-h-5 text-sm text-muted"
        >
          Ready.
        </p>
        <ToolInventory
          detail={detail(tools)}
          diff={diff}
          pendingTools={pendingTools}
          heading="Tools for Filesystem"
          busyAny={busyAny}
          runStates={runStates}
          onRefresh={onRefresh}
          onApprove={onApprove}
          onToggle={vi.fn()}
          onMode={vi.fn()}
          onRun={vi.fn()}
        />
      </div>
    </I18nProvider>,
  )
}

function emptyIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function emptyBox(text = EN_EMPTY) {
  const empty = screen.getByText(text, { selector: "p" })
  return { empty, wrapper: empty.parentElement as HTMLElement }
}

function emptyOverlay(text?: string) {
  return emptyBox(text).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

describe("tool inventory empty copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 18 conservative code-point columns.
    expect([...EN_EMPTY].length).toBe(39)
    expect([...DE_EMPTY].length).toBe(49)
    expect(toolInventoryEmptyCopySeat(EN_EMPTY)).toBe(60)
    expect(toolInventoryEmptyCopySeat(DE_EMPTY)).toBe(60)
    expect(TOOL_INVENTORY_EMPTY_COPY_MIN_SEAT).toBe(20)
    expect(TOOL_INVENTORY_EMPTY_COPY_MAX_SEAT).toBe(160)
    expect(toolInventoryEmptyCopySeat("x")).toBe(20)
    expect(toolInventoryEmptyCopySeat("")).toBe(20)
    expect(toolInventoryEmptyCopySeat("x".repeat(18 * 8))).toBe(160)
    expect(toolInventoryEmptyCopySeat("x".repeat(18 * 9))).toBeNull()
    expect(toolInventoryEmptyCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the single empty note", () => {
    renderInventory()

    const panel = screen.getByTestId("apps-tools-panel")
    expect(panel).toHaveClass("flex", "flex-col", "gap-2")
    const { empty, wrapper } = emptyBox()
    expect(empty).toHaveClass("text-sm", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(panel)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--tool-inventory-empty-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--tool-inventory-empty-copy-seat")).toBe("60px")
    const overlay = emptyOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--tool-inventory-empty-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--tool-inventory-empty-copy-seat)]", "w-full")

    // The 8 pt gaps on both sides keep every neighbour outside the overlay.
    const heading = screen.getByRole("heading", { name: "Tools for Filesystem", level: 3 })
    expect(heading).toHaveClass("sr-only")
    const refresh = within(panel).getByRole("button", { name: "Refresh tools" })
    expect(refresh).toHaveAttribute("data-tool-control", "refresh:")
    const status = screen.getByTestId("apps-tools-status")
    expect(status).toHaveAttribute("role", "status")
    expect(status).toHaveAttribute("aria-live", "polite")
    for (const hostEl of [heading, refresh, status]) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(screen.queryByTestId("apps-tools-list")).toBeNull()
    expect(emptyIslands()).toHaveLength(1)
    expect(emptyIslands().at(0)!.island).toBe(ISLAND)
    expect(emptyIslands().at(0)!.props).toEqual({ emptyText: EN_EMPTY, seat: 60 })
    expect(Object.keys(emptyIslands().at(0)!.props)).toEqual(["emptyText", "seat"])
  })

  it("passes German props with the exact 60 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderInventory({ withSwitch: true })
    const initial = emptyIslands().at(-1)
    expect(initial?.props).toEqual({ emptyText: EN_EMPTY, seat: 60 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_EMPTY, { selector: "p" }))
      .toHaveClass("text-sm", "text-muted", "break-words")
    expect(emptyBox(DE_EMPTY).wrapper.style.getPropertyValue("--tool-inventory-empty-copy-seat"))
      .toBe("60px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(emptyIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { emptyText: DE_EMPTY, seat: 60 },
    })
    expect(Object.keys(emptyIslands().at(-1)!.props)).toEqual(["emptyText", "seat"])
  })

  it("keeps ToolReview approvals and the refresh button interactive outside the overlay", async () => {
    const user = userEvent.setup()
    const onRefresh = vi.fn()
    const onApprove = vi.fn()
    const pending = diffWithPending.added
    renderInventory({ diff: diffWithPending, pendingTools: pending, onRefresh, onApprove })

    const { wrapper } = emptyBox()
    const review = screen.getByTestId("apps-tools-review")
    expect(wrapper.contains(review)).toBe(false)
    expect(emptyOverlay()!.contains(review)).toBe(false)
    await user.click(within(review).getByRole("button", { name: "Approve pending_tool" }))
    expect(onApprove).toHaveBeenCalledWith(
      { tools: ["pending_tool"] },
      "approve:pending_tool",
    )

    const refresh = screen.getByRole("button", { name: "Refresh tools" })
    await user.click(refresh)
    expect(onRefresh).toHaveBeenCalledTimes(1)
    expect(wrapper.contains(refresh)).toBe(false)
    expect(emptyOverlay()!.contains(refresh)).toBe(false)
    expect(emptyIslands()).toHaveLength(1)
    expect(emptyIslands().at(0)!.props).toEqual({ emptyText: EN_EMPTY, seat: 60 })
    // The sibling review island stays independently mounted.
    expect(harness.seen.some((entry) => entry.island === REVIEW_ISLAND)).toBe(true)
  })

  it("keeps the tools list, fingerprint-gated run views and focus flows host-owned", async () => {
    const user = userEvent.setup()
    const tool = readFile({ mode: "ask" })
    renderInventory({
      tools: [tool],
      runStates: {
        read_file: {
          outcome: { text: "stale", truncated: false },
          error: null,
          fingerprint: "old-fingerprint",
        },
      },
    })

    expect(screen.queryByText(EN_EMPTY)).toBeNull()
    expect(emptyIslands()).toEqual([])
    const list = screen.getByTestId("apps-tools-list")
    expect(list).toHaveClass("flex", "flex-col", "gap-2")
    expect(within(list).getByText("Read a workspace file.")).toBeVisible()
    expect(within(list).queryByText("stale")).toBeNull()

    expect(within(list).getByTestId("apps-tool-rule")).toHaveTextContent(
      "read_file · read · asks before acting",
    )
    const select = within(list).getByLabelText("Permission for read_file")
    await user.click(select)
    expect(select).toHaveFocus()
    expect(emptyIslands()).toEqual([])
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
  })

  it("omits the island above the cap and keeps the visible break-words DOM note in en and de", () => {
    const oversized = "x".repeat(18 * 9)
    expect(toolInventoryEmptyCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_EMPTY : DE_EMPTY
      i18n.load({ [locale]: { "apps.tools.empty": oversized } })
      try {
        cleanup()
        renderInventory({ locale })
        expect(screen.getByText(oversized, { selector: "p" }))
          .toHaveClass("text-sm", "text-muted", "break-words")
        const wrapper = screen.getByText(oversized, { selector: "p" }).parentElement as HTMLElement
        expect(wrapper).not.toHaveClass(
          "relative", "min-h-[var(--tool-inventory-empty-copy-seat)]",
        )
        expect(wrapper.style.getPropertyValue("--tool-inventory-empty-copy-seat")).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(emptyIslands()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "apps.tools.empty": original } })
      }
    }
  })
})
