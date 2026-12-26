import { cleanup, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  TASKS_ACTIVITY_DESCRIPTION_COPY_MAX_SEAT,
  TASKS_ACTIVITY_DESCRIPTION_COPY_MIN_SEAT,
  TasksPage,
  tasksActivityDescriptionCopySeat,
} from "../src/tasks/TasksPage"
import { jobs, session } from "./tasks-fixtures"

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

const EN_DESCRIPTION = "Background tasks of this workspace, grouped by state."
const DE_DESCRIPTION = "Hintergrundaufgaben dieses Arbeitsbereichs, nach Zustand gruppiert."
const ISLAND = "openchat-tasks-activity-description-copy"
const SERVER_ISLAND = "openchat-tasks-server-note-copy"
const EN_SERVER_NOTE = "Scheduled tasks run on the server even when the browser is closed."

const fetchMock = vi.fn()
let failLoad: boolean
let jobRows: typeof jobs

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderPage(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter initialEntries={["/tasks"]}>
        <TasksPage />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function descriptionIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function descriptionBox(description = EN_DESCRIPTION) {
  const descriptionEl = screen.getByText(description, { selector: "p" })
  return { description: descriptionEl, wrapper: descriptionEl.parentElement as HTMLElement }
}

function descriptionOverlay(description?: string) {
  return descriptionBox(description).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
  failLoad = false
  jobRows = jobs
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (failLoad && method === "GET") return json({ error: { code: "unavailable" } }, 503)
    if (url === "/api/sessions" && method === "GET") return json([session])
    if (url === "/api/jobs" && method === "GET") return json(jobRows)
    if (url === "/api/permissions" && method === "GET") {
      return json({
        requests: [], handoffs: [], sessionsChecked: 0, sessionsFailed: 0,
        truncated: false, handoffsSupported: true,
      })
    }
    if (url === "/api/apps" && method === "GET") {
      return json({ available: true, servers: [], skills: [] })
    }
    if (/^\/api\/sessions\/[^/]+\/schedules$/.test(url) && method === "GET") return json([])
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("tasks activity description copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 20 conservative code-point columns.
    expect([...EN_DESCRIPTION].length).toBe(53)
    expect([...DE_DESCRIPTION].length).toBe(67)
    expect(tasksActivityDescriptionCopySeat(EN_DESCRIPTION)).toBe(60)
    expect(tasksActivityDescriptionCopySeat(DE_DESCRIPTION)).toBe(80)
    expect(TASKS_ACTIVITY_DESCRIPTION_COPY_MIN_SEAT).toBe(20)
    expect(TASKS_ACTIVITY_DESCRIPTION_COPY_MAX_SEAT).toBe(160)
    expect(tasksActivityDescriptionCopySeat("x")).toBe(20)
    expect(tasksActivityDescriptionCopySeat("")).toBe(20)
    expect(tasksActivityDescriptionCopySeat("x".repeat(20 * 8))).toBe(160)
    expect(tasksActivityDescriptionCopySeat("x".repeat(20 * 9))).toBeNull()
    expect(tasksActivityDescriptionCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the description paragraph", async () => {
    renderPage("en")
    expect(await screen.findByTestId("tasks-activity-section")).toBeInTheDocument()

    const section = screen.getByTestId("tasks-activity-section")
    expect(section).toHaveAttribute("aria-labelledby", "tasks-activity-heading")
    const heading = screen.getByRole("heading", { name: "Activity", level: 2 })
    expect(heading).toHaveAttribute("id", "tasks-activity-heading")
    expect(heading.parentElement).toBe(section)

    const { description, wrapper } = descriptionBox()
    expect(description).toHaveClass("text-sm", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(section)
    expect(wrapper.nextElementSibling).toHaveClass("mt-2")
    expect(wrapper).toHaveClass(
      "mt-1", "relative", "min-h-[var(--tasks-activity-description-copy-seat)]",
    )
    expect(wrapper.style.getPropertyValue("--tasks-activity-description-copy-seat")).toBe("60px")
    const overlay = descriptionOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--tasks-activity-description-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-full", "w-full")

    // The 4 pt mt-1 above and 8 pt mt-2 below keep heading, rows and controls
    // outside the wrapper and overlay.
    const hostEls = [
      heading,
      screen.getByTestId("tasks-server-note"),
      screen.getByTestId("tasks-schedules"),
      screen.getByTestId("tasks-schedules-empty"),
      screen.getByTestId("tasks-create-form"),
      screen.getByTestId("tasks-activity"),
      ...screen.getAllByTestId("tasks-job"),
      ...screen.getAllByTestId("tasks-activity-toggle"),
    ]
    for (const hostEl of hostEls) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(descriptionIslands()).toHaveLength(1)
    expect(descriptionIslands().at(0)!.island).toBe(ISLAND)
    expect(descriptionIslands().at(0)!.props).toEqual({ descriptionText: EN_DESCRIPTION, seat: 60 })
    expect(Object.keys(descriptionIslands().at(0)!.props)).toEqual(["descriptionText", "seat"])

    // The merged Wave-14 tasks-server-note island stays independently mounted.
    expect(screen.getByRole("note")).toHaveTextContent(EN_SERVER_NOTE)
    expect(harness.seen.filter((entry) => entry.island === SERVER_ISLAND)).toEqual([{
      instance: expect.any(Number),
      island: SERVER_ISLAND,
      props: { noteText: EN_SERVER_NOTE, seat: 96 },
    }])
  })

  it("passes German props with the exact 80 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderPage("en", true)
    expect(await screen.findByTestId("tasks-activity-section")).toBeInTheDocument()
    const initial = descriptionIslands().at(-1)
    expect(initial?.props).toEqual({ descriptionText: EN_DESCRIPTION, seat: 60 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_DESCRIPTION, { selector: "p" }))
      .toHaveClass("text-sm", "text-muted", "break-words")
    expect(descriptionBox(DE_DESCRIPTION).wrapper.style.getPropertyValue(
      "--tasks-activity-description-copy-seat",
    )).toBe("80px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(descriptionIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { descriptionText: DE_DESCRIPTION, seat: 80 },
    })
    expect(Object.keys(descriptionIslands().at(-1)!.props)).toEqual(["descriptionText", "seat"])
    expect(harness.seen.some((entry) => entry.island === SERVER_ISLAND)).toBe(true)
  })

  it("omits the island above the cap and keeps the visible break-words DOM description in en and de", async () => {
    const oversized = "x".repeat(20 * 9)
    expect(tasksActivityDescriptionCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_DESCRIPTION : DE_DESCRIPTION
      i18n.load({ [locale]: { "tasks.activity.description": oversized } })
      try {
        cleanup()
        renderPage(locale)
        expect(await screen.findByTestId("tasks-activity-section")).toBeInTheDocument()
        const descriptionEl = screen.getByText(oversized, { selector: "p" })
        expect(descriptionEl).toHaveClass("text-sm", "text-muted", "break-words")
        const wrapper = descriptionEl.parentElement as HTMLElement
        expect(wrapper).toHaveClass("mt-1")
        expect(wrapper).not.toHaveClass("relative", "min-h-[var(--tasks-activity-description-copy-seat)]")
        expect(wrapper.style.getPropertyValue("--tasks-activity-description-copy-seat")).toBe("")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(descriptionIslands()).toEqual([])
        expect(harness.seen.some((entry) => entry.island === SERVER_ISLAND)).toBe(true)
      } finally {
        i18n.load({ [locale]: { "tasks.activity.description": original } })
      }
    }
  })

  it("keeps loading/retry, sections and focus flows host-owned outside the overlay", async () => {
    failLoad = true
    renderPage("en")
    expect(await screen.findByRole("alert")).toHaveTextContent("Tasks could not be loaded.")
    expect(screen.getByRole("link", { name: "Diagnostics" })).toHaveAttribute("href", "/settings")
    expect(screen.queryByTestId("tasks-activity-section")).toBeNull()
    expect(descriptionIslands()).toEqual([])

    failLoad = false
    const user = userEvent.setup()
    await user.click(screen.getByRole("button", { name: "Retry" }))
    expect(await screen.findByTestId("tasks-activity-section")).toBeVisible()
    const { wrapper } = descriptionBox()
    const overlay = descriptionOverlay()!

    const prompt = screen.getByTestId("tasks-create-prompt")
    await user.click(prompt)
    expect(prompt).toHaveFocus()
    const toggle = screen.getAllByTestId("tasks-activity-toggle")[0]!
    await user.click(toggle)
    await waitFor(() => expect(toggle).toHaveAttribute("aria-expanded", "true"))
    const jobLi = toggle.closest('[data-testid="tasks-job"]') as HTMLElement
    const detail = within(jobLi).getByTestId("tasks-activity-detail")
    expect(wrapper.contains(prompt)).toBe(false)
    expect(wrapper.contains(toggle)).toBe(false)
    expect(wrapper.contains(detail)).toBe(false)
    expect(overlay.contains(prompt)).toBe(false)
    expect(overlay.contains(toggle)).toBe(false)
    expect(overlay.contains(detail)).toBe(false)
    expect(descriptionIslands()).toEqual([{
      instance: expect.any(Number),
      island: ISLAND,
      props: { descriptionText: EN_DESCRIPTION, seat: 60 },
    }])
  })
})
