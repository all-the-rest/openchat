import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
  TASKS_SERVER_NOTE_COPY_MAX_SEAT,
  TASKS_SERVER_NOTE_COPY_MIN_SEAT,
  TasksPage,
  tasksServerNoteCopySeat,
} from "../src/tasks/TasksPage"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: record the strict island contract while the host role=note
// copy and every control stay in the DOM. Rust tests cover visuals, AA inks,
// inner radius and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const longNote = vi.hoisted(() => ({ text: null as string | null }))

vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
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
vi.mock("../src/i18n/provider", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/i18n/provider")>()
  return {
    ...actual,
    useT: () => {
      const t = actual.useT()
      return (key: Parameters<typeof t>[0], vars?: Parameters<typeof t>[1]) =>
        key === "tasks.serverNote" && longNote.text !== null ? longNote.text : t(key, vars)
    },
  }
})

const EN_NOTE = "Scheduled tasks run on the server even when the browser is closed."
const DE_NOTE = "Geplante Aufgaben laufen auf dem Server, auch wenn der Browser geschlossen ist."

const fetchMock = vi.fn()
let failLoad: boolean

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function renderPage(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter initialEntries={["/tasks"]}>
        <TasksPage />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function noteIsland() {
  return seen.filter((entry) => entry.island === "openchat-tasks-server-note-copy")
}

beforeEach(() => {
  seen.length = 0
  longNote.text = null
  failLoad = false
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (failLoad && method === "GET") return json({ error: { code: "unavailable" } }, 503)
    if (url === "/api/sessions" && method === "GET") return json([])
    if (url === "/api/jobs" && method === "GET") return json([])
    if (url === "/api/permissions" && method === "GET") {
      return json({
        requests: [], handoffs: [], sessionsChecked: 0, sessionsFailed: 0,
        truncated: false, handoffsSupported: true,
      })
    }
    if (url === "/api/apps" && method === "GET") {
      return json({ available: true, servers: [], skills: [] })
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  longNote.text = null
  vi.unstubAllGlobals()
})

describe("tasks server note copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines + 16 (py-2) over 18 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(66)
    expect([...DE_NOTE].length).toBe(79)
    expect(tasksServerNoteCopySeat(EN_NOTE)).toBe(96)
    expect(tasksServerNoteCopySeat(DE_NOTE)).toBe(116)
    expect(TASKS_SERVER_NOTE_COPY_MIN_SEAT).toBe(36)
    expect(TASKS_SERVER_NOTE_COPY_MAX_SEAT).toBe(240)
    expect(tasksServerNoteCopySeat("x")).toBe(TASKS_SERVER_NOTE_COPY_MIN_SEAT)
    expect(tasksServerNoteCopySeat("")).toBe(TASKS_SERVER_NOTE_COPY_MIN_SEAT)
    expect(tasksServerNoteCopySeat("x".repeat(18 * 11))).toBe(236)
    expect(tasksServerNoteCopySeat("x".repeat(18 * 12))).toBeNull()
    expect(tasksServerNoteCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the note border inset", async () => {
    renderPage("en")
    expect(await screen.findByRole("heading", { level: 1, name: "Tasks" })).toBeVisible()

    const note = screen.getByRole("note")
    expect(note).toHaveAttribute("data-testid", "tasks-server-note")
    expect(note).toHaveTextContent(EN_NOTE)
    expect(note).toHaveClass(
      "break-words", "rounded-row", "border", "border-subtle", "bg-surface",
      "px-3", "py-2", "text-sm", "text-secondary",
      "min-h-[calc(var(--tasks-server-note-copy-seat)+2px)]",
    )
    // The host border-subtle remains the sole border and sole 8 pt radius;
    // the overlay is inset 1 px on all four sides of that border, and its
    // height (seat = py-2 + lines) stops 1 px above the bottom border
    // (host min-height = seat + 2 px).
    const wrapper = note.parentElement!
    expect(wrapper).toHaveClass("relative")
    expect(wrapper.style.getPropertyValue("--tasks-server-note-copy-seat")).toBe("96px")
    const overlay = wrapper.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-[1px]", "top-[1px]",
      "h-[var(--tasks-server-note-copy-seat)]",
    )
    expect(overlay).not.toHaveClass("border", "border-subtle", "rounded-row")
    expect(overlay?.querySelector('[data-rune-island="openchat-tasks-server-note-copy"]'))
      .toHaveClass("h-full", "w-full")

    // Nothing outside the callout is covered: header, status and sections.
    await screen.findByTestId("tasks-schedules-empty")
    expect(wrapper.contains(screen.getByRole("heading", { level: 1 }))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("tasks-schedules-empty"))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("tasks-activity-section"))).toBe(false)
    expect(wrapper.contains(screen.getByTestId("tasks-create-form"))).toBe(false)

    expect(noteIsland()).toEqual([{
      island: "openchat-tasks-server-note-copy",
      props: { noteText: EN_NOTE, seat: 96 },
    }])
  })

  it("passes German props with the exact 116 pt seat", async () => {
    renderPage("de")
    await screen.findByTestId("tasks-schedules-empty")

    const note = screen.getByRole("note")
    expect(note).toHaveTextContent(DE_NOTE)
    expect(note.parentElement!.style.getPropertyValue("--tasks-server-note-copy-seat")).toBe("116px")
    expect(noteIsland()).toEqual([{
      island: "openchat-tasks-server-note-copy",
      props: { noteText: DE_NOTE, seat: 116 },
    }])
  })

  it("omits the island above the cap and keeps the visible break-words DOM note", async () => {
    longNote.text = "x".repeat(18 * 12)
    renderPage("en")
    await screen.findByTestId("tasks-schedules-empty")

    const note = screen.getByRole("note")
    expect(note).toHaveTextContent(longNote.text)
    expect(note).toHaveClass("break-words", "rounded-row", "border", "border-subtle")
    expect(note).not.toHaveClass("relative", "min-h-[calc(var(--tasks-server-note-copy-seat)+2px)]")
    expect(note.parentElement!.style.getPropertyValue("--tasks-server-note-copy-seat")).toBe("")
    expect(note.parentElement!.querySelector('[aria-hidden="true"]')).toBeNull()
    expect(document.querySelector('[data-rune-island="openchat-tasks-server-note-copy"]')).toBeNull()
    expect(noteIsland()).toEqual([])
  })

  it("keeps status, error/retry, sections and focus flows host-owned", async () => {
    failLoad = true
    renderPage("en")
    expect(await screen.findByRole("alert")).toHaveTextContent("Tasks could not be loaded.")
    expect(screen.getByRole("link", { name: "Diagnostics" })).toHaveAttribute("href", "/settings")
    expect(screen.getByRole("note").parentElement!.contains(screen.getByRole("alert"))).toBe(false)

    failLoad = false
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    await screen.findByTestId("tasks-schedules-empty")
    expect(screen.getByTestId("tasks-activity-section")).toBeVisible()
    const prompt = screen.getByTestId("tasks-create-prompt")
    await user.click(prompt)
    expect(prompt).toHaveFocus()
    expect(screen.getByRole("note").parentElement!.contains(prompt)).toBe(false)
    await waitFor(() => expect(noteIsland()).toEqual([{
      island: "openchat-tasks-server-note-copy",
      props: { noteText: EN_NOTE, seat: 96 },
    }]))
  })
})
