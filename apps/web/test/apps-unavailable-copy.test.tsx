import { cleanup, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { AppsResponse } from "@openchat/contracts"
import {
  APPS_UNAVAILABLE_COPY_MAX_SEAT,
  APPS_UNAVAILABLE_COPY_MIN_SEAT,
  appsUnavailableCopySeat,
} from "../src/apps/appsUnavailableCopy"
import {
  AppsPage,
} from "../src/apps/AppsPage"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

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

const EN_NOTE = "Apps are not available in this deployment."
const DE_NOTE = "Apps sind in dieser Installation nicht verfügbar."
const ISLAND = "openchat-apps-unavailable-copy"

const fetchMock = vi.fn()
let fixture: AppsResponse

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  harness.seen.length = 0
  harness.nextInstance = 0
  fixture = { available: false, servers: [], skills: [] }
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = typeof input === "string" ? input : String((input as Request).url)
    const method = init?.method ?? "GET"
    if (url === "/api/apps" && method === "GET") return json(fixture)
    if (url === "/api/auth/google/status" && method === "GET") return json({}, 501)
    if (url === "/api/email" && method === "GET") return json({}, 404)
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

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
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale={locale}>
        {withSwitch ? <LocaleSwitch /> : null}
        <MemoryRouter initialEntries={["/apps"]}>
          <AppsPage />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function islandEntries() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function noteBox(note = EN_NOTE) {
  const noteEl = screen.getByText(note, { selector: "p" })
  return { note: noteEl, wrapper: noteEl.parentElement as HTMLElement }
}

function noteOverlay(note?: string) {
  return noteBox(note).wrapper.querySelector('[aria-hidden="true"]')
}

describe("apps unavailable copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 20 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(42)
    expect([...DE_NOTE].length).toBe(49)
    expect(appsUnavailableCopySeat(EN_NOTE)).toBe(60)
    expect(appsUnavailableCopySeat(DE_NOTE)).toBe(60)
    expect(APPS_UNAVAILABLE_COPY_MIN_SEAT).toBe(20)
    expect(APPS_UNAVAILABLE_COPY_MAX_SEAT).toBe(160)
    expect(appsUnavailableCopySeat("x")).toBe(20)
    expect(appsUnavailableCopySeat("")).toBe(20)
    expect(appsUnavailableCopySeat("x".repeat(20 * 8))).toBe(160)
    expect(appsUnavailableCopySeat("x".repeat(20 * 9))).toBeNull()
    expect(appsUnavailableCopySeat("x".repeat(1_000))).toBeNull()
  })

  it("passes strict en props and confines the overlay to the unavailable paragraph", async () => {
    renderPage("en")
    const note = await screen.findByText(EN_NOTE, { selector: "p" })
    expect(note).toHaveClass("text-sm", "text-muted", "break-words")

    const { wrapper } = noteBox()
    const column = screen.getByRole("heading", { name: "Apps", level: 1 })
      .closest(".max-w-3xl") as HTMLElement
    expect(column).toHaveClass("flex", "w-full", "flex-col", "gap-5", "px-4", "py-6")
    expect(wrapper.parentElement).toBe(column)
    expect(wrapper).toHaveClass("relative", "min-h-[var(--apps-unavailable-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--apps-unavailable-copy-seat")).toBe("60px")

    const overlay = noteOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--apps-unavailable-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--apps-unavailable-copy-seat)]", "w-full")

    // The host owns the header, live region and every control; in this branch
    // `apps-add-open` is absent and no server/skill list is rendered.
    const notice = screen.getByTestId("apps-notice")
    expect(notice).toHaveAttribute("role", "status")
    expect(notice).toHaveAttribute("aria-live", "polite")
    expect(screen.queryByTestId("apps-add-open")).toBeNull()
    expect(screen.queryByTestId("apps-loading")).toBeNull()
    expect(screen.queryByRole("region", { name: "Servers" })).toBeNull()
    const hostEls = [
      screen.getByRole("heading", { name: "Apps", level: 1 }),
      screen.getByText("MCP servers and skills of this workspace. Status comes from the host."),
      notice,
    ]
    for (const hostEl of hostEls) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }

    expect(islandEntries()).toHaveLength(1)
    expect(islandEntries().at(0)!.island).toBe(ISLAND)
    expect(islandEntries().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 60 })
    expect(Object.keys(islandEntries().at(0)!.props)).toEqual(["noteText", "seat"])
  })

  it("passes German props with the exact 60 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    renderPage("en", true)
    await screen.findByText(EN_NOTE, { selector: "p" })
    const initial = islandEntries().at(-1)
    expect(initial?.props).toEqual({ noteText: EN_NOTE, seat: 60 })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_NOTE, { selector: "p" }))
      .toHaveClass("text-sm", "text-muted", "break-words")
    expect(noteBox(DE_NOTE).wrapper.style.getPropertyValue("--apps-unavailable-copy-seat"))
      .toBe("60px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(islandEntries().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { noteText: DE_NOTE, seat: 60 },
    })
    expect(Object.keys(islandEntries().at(-1)!.props)).toEqual(["noteText", "seat"])
  })

  it("keeps the host error-retry branch and focus lifecycle outside the overlay", async () => {
    const user = userEvent.setup()
    fetchMock.mockRejectedValueOnce(new Error("offline"))
    renderPage("en")
    const retry = await screen.findByRole("button", { name: "Retry" })
    const diagnostics = screen.getByRole("link", { name: "Diagnostics" })
    expect(islandEntries()).toEqual([])

    await user.click(retry)
    expect(await screen.findByText(EN_NOTE, { selector: "p" }))
      .toBeInTheDocument()
    await waitFor(() => expect(islandEntries()).toHaveLength(1))
    const { wrapper } = noteBox()
    const overlay = noteOverlay()!
    expect(screen.queryByTestId("apps-loading")).toBeNull()
    expect(wrapper.contains(screen.getByTestId("apps-notice"))).toBe(false)
    expect(overlay.contains(screen.getByTestId("apps-notice"))).toBe(false)
    expect(wrapper.contains(retry)).toBe(false)
    expect(wrapper.contains(diagnostics)).toBe(false)

    // The island adds no tab stops and never receives focus.
    const heading = screen.getByRole("heading", { name: "Apps", level: 1 })
    expect(heading).toHaveAttribute("tabindex", "-1")
    await user.tab()
    expect(overlay.contains(document.activeElement)).toBe(false)
    heading.focus()
    expect(heading).toHaveFocus()
    expect(overlay.contains(heading)).toBe(false)
  })

  it("mounts no island in the ready branch where apps-add-open and lists live", async () => {
    fixture = { available: true, servers: [], skills: [] }
    renderPage("en")
    expect(await screen.findByRole("region", { name: "Servers" })).toBeInTheDocument()
    expect(screen.getByTestId("apps-add-open")).toBeInTheDocument()
    expect(screen.queryByText(EN_NOTE, { selector: "p" })).toBeNull()
    expect(islandEntries()).toEqual([])
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
  })

  it("omits the island above the cap and keeps the visible break-words DOM note in en and de", async () => {
    const oversized = "x".repeat(20 * 9)
    expect(appsUnavailableCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_NOTE : DE_NOTE
      i18n.load({ [locale]: { "apps.unavailable": oversized } })
      try {
        cleanup()
        renderPage(locale)
        expect(await screen.findByText(oversized, { selector: "p" }))
          .toHaveClass("text-sm", "text-muted", "break-words")
        const wrapper = screen.getByText(oversized, { selector: "p" }).parentElement as HTMLElement
        expect(wrapper).not.toHaveClass(
          "relative", "min-h-[var(--apps-unavailable-copy-seat)]",
        )
        expect(wrapper.style.getPropertyValue("--apps-unavailable-copy-seat")).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(islandEntries()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "apps.unavailable": original } })
      }
    }
  })
})
