import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { McpToolMode, McpToolPolicy } from "@openchat/contracts"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  TOOL_POLICY_READ_ASK_NOTE_COPY_MAX_SEAT,
  TOOL_POLICY_READ_ASK_NOTE_COPY_MIN_SEAT,
  ToolPolicyRow,
  toolPolicyReadAskNoteCopySeat,
} from "../src/apps/ToolPolicyRow"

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

const EN_NOTE = "A read tool set to ask still needs approval before it runs."
const DE_NOTE = "Ein lesendes Werkzeug mit „Erst fragen“ braucht vor jeder Ausführung eine Freigabe."
const EN_WRITE_NOTE = "Write tools ask before acting by default."
const ISLAND = "openchat-tool-policy-read-ask-note-copy"
const WRITE_ISLAND = "openchat-tool-policy-write-default-note-copy"

function tool(overrides: Partial<McpToolPolicy> = {}): McpToolPolicy {
  return {
    server: "filesystem",
    name: "read_file",
    description: "Read a workspace file.",
    classification: "read",
    enabled: true,
    mode: "ask",
    pending: false,
    approved: true,
    status: "approved",
    inputSchema: {
      type: "object",
      properties: { path: { type: "string" } },
    },
    ...overrides,
  }
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderRow(
  item: McpToolPolicy = tool(),
  locale: "en" | "de" = "en",
  withSwitch = false,
) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter>
        <ul>
          <ToolPolicyRow
            tool={item}
            busyAny={false}
            runOutcome={null}
            runError={null}
            onToggle={vi.fn()}
            onMode={vi.fn()}
            onRun={vi.fn()}
          />
        </ul>
      </MemoryRouter>
    </I18nProvider>,
  )
}

function noteIslands(island = ISLAND) {
  return harness.seen.filter((entry) => entry.island === island)
}

function noteBox(note = EN_NOTE) {
  const noteEl = screen.getByText(note, { selector: "p" })
  return { note: noteEl, wrapper: noteEl.parentElement as HTMLElement }
}

function noteOverlay(note?: string) {
  return noteBox(note).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  cleanup()
})

describe("tool policy read-ask note copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*lines over 18 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(59)
    expect([...DE_NOTE].length).toBe(83)
    expect(toolPolicyReadAskNoteCopySeat(EN_NOTE)).toBe(68)
    expect(toolPolicyReadAskNoteCopySeat(DE_NOTE)).toBe(85)
    expect(TOOL_POLICY_READ_ASK_NOTE_COPY_MIN_SEAT).toBe(17)
    expect(TOOL_POLICY_READ_ASK_NOTE_COPY_MAX_SEAT).toBe(160)
    expect(toolPolicyReadAskNoteCopySeat("x")).toBe(17)
    expect(toolPolicyReadAskNoteCopySeat("")).toBe(17)
    expect(toolPolicyReadAskNoteCopySeat("x".repeat(18 * 9))).toBe(153)
    expect(toolPolicyReadAskNoteCopySeat("x".repeat(18 * 10))).toBeNull()
    expect(toolPolicyReadAskNoteCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("mounts strictly for read + ask + !pending, across enabled states", () => {
    for (const enabled of [true, false]) {
      cleanup()
      harness.seen.length = 0
      renderRow(tool({ enabled }))
      const row = screen.getByTestId("apps-tool")
      expect(row).toHaveClass(
        "flex", "flex-col", "gap-1", "rounded-row", "border", "border-subtle", "bg-surface", "px-3", "py-2",
      )
      expect(within(row).getByText(EN_NOTE, { selector: "p" }))
        .toHaveClass("text-xs", "text-muted", "break-words")
      expect(noteIslands()).toHaveLength(1)
      expect(noteIslands().at(0)!.island).toBe(ISLAND)
      expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 68 })
      expect(Object.keys(noteIslands().at(0)!.props)).toEqual(["noteText", "seat"])
      expect(noteIslands(WRITE_ISLAND)).toEqual([])
      expect(document.querySelector(`[data-rune-island="${WRITE_ISLAND}"]`)).toBeNull()
    }
  })

  it("does not mount the note or island for any other condition combination", () => {
    const cases: Array<[string, Partial<McpToolPolicy>]> = [
      ["write + ask", { classification: "write", mode: "ask" }],
      ["unknown + ask", { classification: "banana", mode: "ask" }],
      ["read + allow", { classification: "read", mode: "allow" }],
      ["read + block", { classification: "read", mode: "block" }],
      ["read + ask + pending", { classification: "read", mode: "ask", pending: true, approved: false }],
    ]
    for (const [label, overrides] of cases) {
      cleanup()
      harness.seen.length = 0
      renderRow(tool(overrides))
      expect(screen.queryByText(EN_NOTE, { selector: "p" }), label).toBeNull()
      expect(noteIslands(), label).toEqual([])
      expect(document.querySelector(`[data-rune-island="${ISLAND}"]`), label).toBeNull()
      expect(within(screen.getByTestId("apps-tool")).getByTestId("apps-tool-rule"))
        .toBeInTheDocument()
      // Description is still host DOM regardless of the note condition.
      expect(screen.getByText("Read a workspace file.")).toBeInTheDocument()
    }
  })

  it("is mutually exclusive with the W16 write-default note island for every classification/mode/pending state", () => {
    for (const classification of ["read", "write", "banana"]) {
      for (const mode of ["allow", "ask", "block"] as McpToolMode[]) {
        for (const pending of [false, true]) {
          cleanup()
          harness.seen.length = 0
          renderRow(tool({ classification, mode, pending, approved: !pending }))
          const read = noteIslands(ISLAND)
          const write = noteIslands(WRITE_ISLAND)
          expect(read.length + write.length, `${classification}/${mode}/pending=${pending}`)
            .toBeLessThanOrEqual(1)
          expect(
            document.querySelectorAll('[data-rune-island^="openchat-tool-policy-"]').length,
            `${classification}/${mode}/pending=${pending}`,
          ).toBe(read.length + write.length)
          if (classification === "read" && mode === "ask" && !pending) {
            expect(read).toHaveLength(1)
            expect(write).toEqual([])
            expect(screen.queryByText(EN_WRITE_NOTE, { selector: "p" })).toBeNull()
          } else if (classification === "write" && mode === "ask" && !pending) {
            expect(write).toHaveLength(1)
            expect(read).toEqual([])
            expect(screen.queryByText(EN_NOTE, { selector: "p" })).toBeNull()
          } else {
            expect(read).toEqual([])
            expect(write).toEqual([])
          }
        }
      }
    }
  })

  it("confines the overlay to the note paragraph and keeps all host controls and aria seams outside", () => {
    renderRow()
    const { note, wrapper } = noteBox()
    expect(wrapper.parentElement).toBe(screen.getByTestId("apps-tool"))
    expect(wrapper).toHaveClass("relative", "min-h-[var(--tool-policy-read-ask-note-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--tool-policy-read-ask-note-copy-seat")).toBe("68px")
    const overlay = noteOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--tool-policy-read-ask-note-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--tool-policy-read-ask-note-copy-seat)]", "w-full")

    const row = screen.getByTestId("apps-tool")
    const rule = within(row).getByTestId("apps-tool-rule")
    const select = within(row).getByRole("combobox")
    const toggle = within(row).getByRole("checkbox")
    const runOpen = within(row).getByTestId("apps-tool-run-open")
    expect(select).toHaveAttribute("aria-describedby", rule.id)
    expect(rule.id).toBeTruthy()
    expect(rule).toHaveTextContent("read_file · read · asks before acting")
    expect(toggle).toHaveAttribute("data-tool-control", "toggle:read_file")
    expect(select).toHaveAttribute("data-tool-control", "mode:read_file")
    expect(runOpen).toHaveAttribute("aria-label", "Run read_file")
    expect(within(row).getByText("read", { exact: true })).toBeInTheDocument()
    expect(within(row).getByText("Read a workspace file.")).toBeInTheDocument()
    for (const hostEl of [rule, select, toggle, runOpen]) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(noteIslands()).toHaveLength(1)
  })

  it("passes German props with the exact 85 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderRow(tool(), "en", true)
    const initial = noteIslands().at(-1)
    expect(initial?.props).toEqual({ noteText: EN_NOTE, seat: 68 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_NOTE, { selector: "p" }))
      .toHaveClass("text-xs", "text-muted", "break-words")
    expect(noteBox(DE_NOTE).wrapper.style.getPropertyValue("--tool-policy-read-ask-note-copy-seat"))
      .toBe("85px")
    expect(noteOverlay(DE_NOTE)).toHaveClass("h-[var(--tool-policy-read-ask-note-copy-seat)]")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(noteIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { noteText: DE_NOTE, seat: 85 },
    })
    expect(Object.keys(noteIslands().at(-1)!.props)).toEqual(["noteText", "seat"])
  })

  it("keeps toggle, permission select, run form and close focus restore host-owned", async () => {
    const user = userEvent.setup()
    const onToggle = vi.fn()
    const onMode = vi.fn()
    const onRun = vi.fn()
    render(
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ul>
            <ToolPolicyRow
              tool={tool()}
              busyAny={false}
              runOutcome={null}
              runError={null}
              onToggle={onToggle}
              onMode={onMode}
              onRun={onRun}
            />
          </ul>
        </MemoryRouter>
      </I18nProvider>,
    )
    const row = screen.getByTestId("apps-tool")
    const { wrapper } = noteBox()
    const toggle = within(row).getByRole("checkbox")
    await user.click(toggle)
    expect(onToggle).toHaveBeenCalledWith(expect.objectContaining({ name: "read_file" }), false)
    await user.selectOptions(within(row).getByRole("combobox"), "allow" satisfies McpToolMode)
    expect(onMode).toHaveBeenCalledWith(expect.objectContaining({ name: "read_file" }), "allow")

    const runOpen = within(row).getByTestId("apps-tool-run-open")
    expect(runOpen).toHaveAttribute("aria-expanded", "false")
    await user.click(runOpen)
    expect(runOpen).toHaveAttribute("aria-expanded", "true")
    const form = screen.getByTestId("apps-tool-run-form")
    expect(wrapper.contains(form)).toBe(false)
    expect(noteOverlay()!.contains(form)).toBe(false)
    const close = within(form).getByRole("button", { name: "Close run form for read_file" })
    await user.click(close)
    await waitFor(() => expect(runOpen).toHaveFocus())
    expect(screen.queryByTestId("apps-tool-run-form")).toBeNull()
    expect(noteIslands()).toHaveLength(1)
    expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 68 })
  })

  it("omits the island above the cap and keeps the visible break-words DOM note in en and de", () => {
    const oversized = "x".repeat(18 * 10)
    expect(toolPolicyReadAskNoteCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_NOTE : DE_NOTE
      i18n.load({ [locale]: { "apps.toolReadAskNote": oversized } })
      try {
        cleanup()
        renderRow(tool(), locale)
        expect(screen.getByText(oversized, { selector: "p" }))
          .toHaveClass("text-xs", "text-muted", "break-words")
        const wrapper = screen.getByText(oversized, { selector: "p" }).parentElement as HTMLElement
        expect(wrapper).not.toHaveClass("relative", "min-h-[var(--tool-policy-read-ask-note-copy-seat)]")
        expect(wrapper.style.getPropertyValue("--tool-policy-read-ask-note-copy-seat")).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(noteIslands()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "apps.toolReadAskNote": original } })
      }
    }
  })
})
