import { cleanup, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { SharedChat } from "@openchat/contracts"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  SHARED_CHAT_READONLY_NOTE_COPY_MAX_SEAT,
  SHARED_CHAT_READONLY_NOTE_COPY_MIN_SEAT,
  SharedChatPage,
  sharedChatReadonlyNoteCopySeat,
} from "../src/pages/SharedChatPage"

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
    const serialized = JSON.stringify(entry)
    if (!harness.seen.some((prev) => JSON.stringify(prev) === serialized)) {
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

const ISLAND = "openchat-shared-chat-readonly-note-copy"
const SEAT_VAR = "--shared-chat-readonly-note-copy-seat"

const EN_NOTE =
  "Read-only view. Messages are shown as text without tools or attachments."
const DE_NOTE =
  "Schreibgeschützte Ansicht. Nachrichten werden als Text ohne Werkzeuge oder Anhänge gezeigt."

const CHAT: SharedChat = {
  title: "Planning notes",
  createdAt: 1_700_000_000_000,
  expiresAt: 1_800_000_000_000,
  messages: [
    { id: "m1", role: "user", text: "What is the plan?", created: 1 },
    { id: "m2", role: "assistant", text: "Ship it.", created: 2 },
  ],
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderShared(
  client: { sharedChat: (token: string) => Promise<SharedChat> },
  locale: "en" | "de" = "en",
  withSwitch = false,
) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter initialEntries={["/shared/token-1"]}>
        <Routes>
          <Route path="/shared/:token" element={<SharedChatPage client={client} />} />
        </Routes>
      </MemoryRouter>
    </I18nProvider>,
  )
}

function noteIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function noteBox(note = EN_NOTE) {
  const p = screen.getByText(note, { selector: "p" })
  return { note: p, wrapper: p.parentElement as HTMLElement }
}

function noteOverlay(note?: string) {
  return noteBox(note).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  cleanup()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("shared chat readonly note copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 17*lines over 22 conservative code-point columns.
    expect([...EN_NOTE].length).toBe(72)
    expect([...DE_NOTE].length).toBe(91)
    expect(sharedChatReadonlyNoteCopySeat(EN_NOTE)).toBe(68)
    expect(sharedChatReadonlyNoteCopySeat(DE_NOTE)).toBe(85)
    expect(SHARED_CHAT_READONLY_NOTE_COPY_MIN_SEAT).toBe(17)
    expect(SHARED_CHAT_READONLY_NOTE_COPY_MAX_SEAT).toBe(160)
    expect(sharedChatReadonlyNoteCopySeat("x")).toBe(17)
    expect(sharedChatReadonlyNoteCopySeat("")).toBe(17)
    expect(sharedChatReadonlyNoteCopySeat("x".repeat(22 * 9))).toBe(153)
    expect(sharedChatReadonlyNoteCopySeat("x".repeat(22 * 10))).toBeNull()
    expect(sharedChatReadonlyNoteCopySeat("x".repeat(1_000))).toBeNull()
    expect(sharedChatReadonlyNoteCopySeat("界".repeat(400))).toBeNull()
  })

  it("passes strict ready-only props and confines the overlay to the single note paragraph", async () => {
    const client = { sharedChat: vi.fn(async () => CHAT) }
    renderShared(client)

    const frame = await screen.findByTestId("shared-chat")
    expect(frame).toHaveClass("mx-auto", "w-full", "max-w-[768px]", "px-4", "py-10")
    const header = frame.querySelector("header")!
    expect(header).toHaveClass("border-b", "border-subtle", "pb-4")

    const expiry = screen.getByTestId("shared-chat-expiry")
    expect(expiry).toHaveClass("mt-1", "text-xs", "text-muted")
    expect(expiry).toHaveTextContent("This link expires on")
    const { note, wrapper } = noteBox()
    expect(note).toHaveClass("text-xs", "text-muted", "break-words")
    expect(wrapper.parentElement).toBe(header)
    expect(wrapper).toHaveClass("relative", "mt-1", "min-h-[var(--shared-chat-readonly-note-copy-seat)]")
    expect(wrapper.style.getPropertyValue(SEAT_VAR)).toBe("68px")
    const overlay = noteOverlay()
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--shared-chat-readonly-note-copy-seat)]",
    )
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--shared-chat-readonly-note-copy-seat)]", "w-full")

    // Dynamic title, expiry line, header border and message rows stay host-owned.
    const hostEls = [
      screen.getByRole("heading", { name: "Planning notes", level: 1 }),
      expiry,
      screen.getByText("What is the plan?"),
      screen.getByTestId("shared-message-m1"),
      screen.getByTestId("shared-message-m2"),
      frame.querySelector("ol")!,
    ]
    for (const hostEl of hostEls) {
      expect(wrapper.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }
    expect(client.sharedChat).toHaveBeenCalledWith("token-1")
    expect(noteIslands()).toHaveLength(1)
    expect(noteIslands().at(0)!.island).toBe(ISLAND)
    expect(noteIslands().at(0)!.props).toEqual({ noteText: EN_NOTE, seat: 68 })
    expect(Object.keys(noteIslands().at(0)!.props)).toEqual(["noteText", "seat"])
    expect(JSON.stringify(noteIslands())).not.toContain("token-1")
  })

  it("passes German props with the exact 85 pt seat and updates the same instance on a locale switch", async () => {
    const user = userEvent.setup()
    const client = { sharedChat: vi.fn(async () => CHAT) }
    renderShared(client, "en", true)
    expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
    const initial = noteIslands().at(-1)
    expect(initial?.props).toEqual({ noteText: EN_NOTE, seat: 68 })

    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByText(DE_NOTE, { selector: "p" }))
      .toHaveClass("text-xs", "text-muted", "break-words")
    expect(noteBox(DE_NOTE).wrapper.style.getPropertyValue(SEAT_VAR)).toBe("85px")
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveAttribute("data-rune-instance", String(initial!.instance))
    expect(noteIslands().at(-1)).toEqual({
      instance: initial!.instance,
      island: ISLAND,
      props: { noteText: DE_NOTE, seat: 85 },
    })
    expect(Object.keys(noteIslands().at(-1)!.props)).toEqual(["noteText", "seat"])
  })

  it("mounts no island in the loading branch and mounts once when the fetch resolves", async () => {
    let resolve!: (chat: SharedChat) => void
    const client = {
      sharedChat: vi.fn(() => new Promise<SharedChat>((done) => { resolve = done })),
    }
    renderShared(client)

    expect(screen.getByTestId("shared-chat-loading")).toBeInTheDocument()
    expect(screen.queryByText(EN_NOTE)).toBeNull()
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    expect(noteIslands()).toEqual([])

    resolve(CHAT)
    expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
    expect(screen.queryByTestId("shared-chat-loading")).toBeNull()
    expect(noteIslands()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { noteText: EN_NOTE, seat: 68 },
    }])
  })

  it("mounts no island in unknown/failed branches and keeps retry outside the overlay", async () => {
    const { ApiError } = await import("../src/api/transport")
    const unknown = {
      sharedChat: vi.fn(async () => { throw new ApiError(404, "nope", "share_unknown") }),
    }
    const { unmount } = renderShared(unknown)
    expect(await screen.findByTestId("shared-chat-unavailable"))
      .toHaveTextContent("This link is not available")
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()
    expect(noteIslands()).toEqual([])
    unmount()

    const sharedChat = vi
      .fn()
      .mockRejectedValueOnce(new ApiError(503, "down"))
      .mockResolvedValueOnce(CHAT)
    renderShared({ sharedChat })

    const retry = await screen.findByRole("button", { name: "Retry" })
    expect(noteIslands()).toEqual([])
    expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
    await userEvent.click(retry)

    expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
    expect(screen.queryByRole("button", { name: "Retry" })).not.toBeInTheDocument()
    // Instance 2: the unknown branch above mounted the separate
    // `openchat-shared-chat-unknown-body-copy` island as instance 1.
    expect(noteIslands()).toEqual([{
      instance: 2,
      island: ISLAND,
      props: { noteText: EN_NOTE, seat: 68 },
    }])
    expect(noteOverlay()!.contains(retry)).toBe(false)
  })

  it("omits the island above the cap and keeps the visible break-words DOM note in en and de", async () => {
    const oversized = "x".repeat(22 * 10)
    expect(sharedChatReadonlyNoteCopySeat(oversized)).toBeNull()
    const enI18n = getI18n("en")
    const deI18n = getI18n("de")

    for (const locale of ["en", "de"] as const) {
      const i18n = locale === "en" ? enI18n : deI18n
      const original = locale === "en" ? EN_NOTE : DE_NOTE
      i18n.load({ [locale]: { "share.readOnly": oversized } })
      try {
        cleanup()
        harness.seen.length = 0
        harness.nextInstance = 0
        renderShared({ sharedChat: vi.fn(async () => CHAT) }, locale)
        expect(await screen.findByTestId("shared-chat")).toBeInTheDocument()
        expect(screen.getByText(oversized, { selector: "p" }))
          .toHaveClass("text-xs", "text-muted", "break-words")
        const wrapper = screen.getByText(oversized, { selector: "p" }).parentElement as HTMLElement
        expect(wrapper).toHaveClass("mt-1")
        expect(wrapper).not.toHaveClass("relative", "min-h-[var(--shared-chat-readonly-note-copy-seat)]")
        expect(wrapper.style.getPropertyValue(SEAT_VAR)).toBe("0px")
        expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
        expect(document.querySelector(`[data-rune-island="${ISLAND}"]`)).toBeNull()
        expect(noteIslands()).toEqual([])
      } finally {
        i18n.load({ [locale]: { "share.readOnly": original } })
      }
    }
  })
})
