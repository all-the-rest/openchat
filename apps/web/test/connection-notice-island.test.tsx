import { act, render, screen, waitFor, within } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { setAuthMode } from "../src/auth/header-mode"
import { ConnectionNotice, connectionNoticeSeat } from "../src/chat/ConnectionNotice"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
import { ThemeProvider } from "../src/theme/provider"


const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the island contract while the React live regions
// keep the accessible/visible notice text. The visual side is covered by Rust tests.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props }: { island: string; props: Record<string, unknown> }) => {
    seen.push({ island, props })
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className="h-[var(--connection-notice-seat)] w-full"
      />
    )
  },
}))


const mocks = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listInbox: vi.fn(),
  cancelQueued: vi.fn(),
  listSessions: vi.fn(),
  chatFiles: vi.fn(),
  deleteChatFile: vi.fn(),
  chatFileDownloadUrl: vi.fn(),
  createSession: vi.fn(),
  prompt: vi.fn(),
  interrupt: vi.fn(),
  listPermissions: vi.fn(async () => []),
  replyPermission: vi.fn(async () => undefined),
  listForms: vi.fn(async () => []),
  replyForm: vi.fn(async () => undefined),
  models: vi.fn(async () => []),
  agents: vi.fn(async () => []),
}))

vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {
    readonly status: number
    readonly code: string | undefined

    constructor(status: number, message: string, code?: string) {
      super(message)
      this.status = status
      this.code = code
    }

    get isUnauthorized(): boolean {
      return this.status === 401
    }
  },
}))

type Listener = (event: MessageEvent) => void

class FakeEventSource {
  static instances: FakeEventSource[] = []

  readonly url: string
  closed = false
  private listeners = new Map<string, Set<Listener>>()

  constructor(url: string) {
    this.url = url
    FakeEventSource.instances.push(this)
  }

  addEventListener(type: string, listener: Listener): void {
    const set = this.listeners.get(type) ?? new Set<Listener>()
    set.add(listener)
    this.listeners.set(type, set)
  }

  removeEventListener(type: string, listener: Listener): void {
    this.listeners.get(type)?.delete(listener)
  }

  close(): void {
    this.closed = true
  }

  emit(type: string): void {
    const event = { type } as MessageEvent
    for (const listener of this.listeners.get(type) ?? []) listener(event)
  }
}

function source(): FakeEventSource {
  const instance = FakeEventSource.instances.at(-1)
  if (!instance) throw new Error("EventSource was not created")
  return instance
}

function wrap(children: ReactNode, entries: string[] = ["/c/ses_1"]) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <SessionsProvider>
          <EventStreamProvider>
            <MemoryRouter initialEntries={entries}>{children}</MemoryRouter>
          </EventStreamProvider>
        </SessionsProvider>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function renderChat() {
  return wrap(
    <Routes>
      <Route path="/c/:sessionId" element={<ChatPage />} />
    </Routes>,
  )
}


beforeEach(() => {
  setAuthMode(null)
  seen.length = 0
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listMessages.mockResolvedValue([])
  mocks.listInbox.mockResolvedValue([])
  mocks.listSessions.mockResolvedValue([])
  mocks.chatFiles.mockResolvedValue({
    files: [],
    quota: { usedBytes: 0, quotaBytes: 1024, totalUsedBytes: 0, totalQuotaBytes: 4096 },
  })
})

afterEach(() => {
  setAuthMode(null)
  vi.unstubAllGlobals()
})

describe("connection notice island", () => {
  it("computes the island seat from wrapped lines with fine/coarse floors and a cap", () => {
    expect(connectionNoticeSeat("Reconnected", false)).toBe(40)
    expect(connectionNoticeSeat("Reconnected", true)).toBe(48)
    expect(connectionNoticeSeat("", false)).toBe(40)
    expect(connectionNoticeSeat("Connection lost — reconnecting…", false)).toBe(78)
    // de copy beside the dismiss action: 46 chars at 15 columns = 4 lines.
    expect(connectionNoticeSeat("Verbindung unterbrochen – neuer Versuch läuft…", true)).toBe(98)
    // Header-mode sign-in copy rides beside the wider action: 10 columns.
    expect(connectionNoticeSeat("Your sign-in expired. Sign in again to resume live updates.", false, true)).toBe(138)
    expect(connectionNoticeSeat("Deine Anmeldung ist abgelaufen. Melde dich erneut an, um Live-Updates fortzusetzen.", true, true)).toBe(198)
    expect(connectionNoticeSeat("X".repeat(8_000), false)).toBe(300)
    expect(connectionNoticeSeat("X".repeat(8_000), true)).toBe(300)
  })

  it("mounts the visual island over icon and text only with exact seat and tone", async () => {
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))
    const lost = screen.getByTestId("connection-lost")
    const back = screen.getByTestId("connection-reconnected")
    expect(within(lost).queryByTestId("rune-surface")).toBeNull()
    expect(within(back).queryByTestId("rune-surface")).toBeNull()

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    await waitFor(() => expect(lost).toHaveTextContent("Connection lost — reconnecting…"))
    expect(within(back).queryByTestId("rune-surface")).toBeNull()
    expect(lost).toHaveClass("h-[var(--connection-notice-seat)]")
    expect(lost.style.getPropertyValue("--connection-notice-seat")).toBe("78px")
    const lostSurface = within(lost).getByTestId("rune-surface")
    expect(lostSurface).toHaveAttribute("data-rune-island", "openchat-connection-notice")
    expect(lostSurface.className).toContain("h-[var(--connection-notice-seat)]")
    expect(lostSurface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(lostSurface.parentElement?.className).toContain("pointer-events-none")
    expect(seen.filter((entry) => entry.island === "openchat-connection-notice").at(-1)).toEqual({
      island: "openchat-connection-notice",
      props: {
        text: "Connection lost — reconnecting…",
        tone: "warning",
        seat: connectionNoticeSeat("Connection lost — reconnecting…", false),
      },
    })

    act(() => source().emit("open"))
    await waitFor(() => expect(back).toHaveTextContent("Reconnected"))
    expect(within(lost).queryByTestId("rune-surface")).toBeNull()
    expect(back.style.getPropertyValue("--connection-notice-seat")).toBe("40px")
    const backSurface = within(back).getByTestId("rune-surface")
    expect(backSurface).toHaveAttribute("data-rune-island", "openchat-connection-notice")
    expect(backSurface.parentElement).toHaveAttribute("aria-hidden", "true")
    expect(backSurface.parentElement?.className).toContain("pointer-events-none")
    expect(seen.filter((entry) => entry.island === "openchat-connection-notice").at(-1)).toEqual({
      island: "openchat-connection-notice",
      props: { text: "Reconnected", tone: "success", seat: 40 },
    })
  })

  it("passes the sign-in copy and its seat in header mode", async () => {
    setAuthMode("header")
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    const text = "Your sign-in expired. Sign in again to resume live updates."
    const lost = screen.getByTestId("connection-lost")
    await waitFor(() => expect(lost).toHaveTextContent(text))
    expect(lost.style.getPropertyValue("--connection-notice-seat")).toBe("138px")
    expect(within(lost).getByTestId("connection-sign-in")).toHaveTextContent("Sign in again")
    expect(seen.filter((entry) => entry.island === "openchat-connection-notice").at(-1)).toEqual({
      island: "openchat-connection-notice",
      props: {
        text,
        tone: "warning",
        seat: connectionNoticeSeat(text, false, true),
      },
    })
  })
})
