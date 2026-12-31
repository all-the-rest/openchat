import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { setAuthMode } from "../src/auth/header-mode"
import { ConnectionNotice } from "../src/chat/ConnectionNotice"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
import { LandingPage } from "../src/pages/LandingPage"
import { ThemeProvider } from "../src/theme/provider"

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

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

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

function renderLanding() {
  return wrap(
    <Routes>
      <Route path="/" element={<LandingPage />} />
    </Routes>,
    ["/"],
  )
}

beforeEach(() => {
  setAuthMode(null)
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

describe("connection recovery notice", () => {
  it("asks for a fresh sign-in on an SSE failure in header mode", async () => {
    setAuthMode("header")
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    act(() => source().emit("open"))
    act(() => source().emit("error"))

    await waitFor(() =>
      expect(screen.getByTestId("connection-lost")).toHaveTextContent(
        "Your sign-in expired. Sign in again",
      ),
    )
    expect(screen.getByTestId("connection-sign-in")).toHaveTextContent("Sign in again")
    expect(screen.queryByRole("button", { name: "Dismiss" })).toBeNull()
  })

  it("announces the outage, the recovery, and reloads the session exactly once", async () => {
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))
    expect(screen.getByTestId("connection-lost")).toBeEmptyDOMElement()

    // The first open is the initial connection, not a reconnect.
    act(() => source().emit("open"))
    act(() => source().emit("error"))

    const lost = screen.getByTestId("connection-lost")
    expect(lost).toHaveAttribute("aria-live", "assertive")
    await waitFor(() => expect(lost).toHaveTextContent("Connection lost — reconnecting…"))

    act(() => source().emit("open"))

    const back = screen.getByTestId("connection-reconnected")
    expect(back).toHaveAttribute("aria-live", "polite")
    await waitFor(() => expect(back).toHaveTextContent("Reconnected"))

    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(2))
    expect(mocks.listMessages).toHaveBeenCalledTimes(2)
  })

  it("dismisses the outage notice and shows it again on the next outage", async () => {
    const user = userEvent.setup()
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    const lost = screen.getByTestId("connection-lost")
    await waitFor(() => expect(lost).toHaveTextContent("Connection lost"))

    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(lost).toBeEmptyDOMElement()

    act(() => source().emit("open"))
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(2))

    act(() => source().emit("error"))
    await waitFor(() => expect(lost).toHaveTextContent("Connection lost"))
  })

  it("keeps the reconnected hint only for a short while", async () => {
    wrap(
      <>
        {/* A wide window keeps the assertion stable under load; the test only
            needs the notice to appear once and then disappear. */}
        <ConnectionNotice reconnectedMs={400} />
        <Routes>
          <Route path="/c/:sessionId" element={<p>chat</p>} />
        </Routes>
      </>,
    )

    // The first open is the initial connection, not a reconnect.
    act(() => source().emit("open"))
    expect(screen.getByTestId("connection-reconnected")).toBeEmptyDOMElement()

    act(() => source().emit("open"))
    await waitFor(() =>
      expect(screen.getByTestId("connection-reconnected")).toHaveTextContent("Reconnected"),
    )
    await waitFor(
      () => expect(screen.getByTestId("connection-reconnected")).toBeEmptyDOMElement(),
      { timeout: 2_000 },
    )
  })

  it("keeps the reconnected hint while its dismiss button has focus", async () => {
    wrap(
      <>
        <ConnectionNotice reconnectedMs={150} />
        <Routes>
          <Route path="/c/:sessionId" element={<p>chat</p>} />
        </Routes>
      </>,
    )

    act(() => source().emit("open"))
    act(() => source().emit("open"))
    const back = screen.getByTestId("connection-reconnected")
    await waitFor(() => expect(back).toHaveTextContent("Reconnected"))
    const dismiss = back.querySelector("button")
    if (!dismiss) throw new Error("dismiss button missing")
    act(() => dismiss.focus())

    // Past the auto-dismiss window: the focused button must not vanish.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 400))
    })
    expect(back).toHaveTextContent("Reconnected")

    await userEvent.setup().click(screen.getByRole("button", { name: "Dismiss" }))
    expect(back).toBeEmptyDOMElement()
  })

  it("keeps both live regions mounted and changes only their text", async () => {
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    const alertRegion = screen.getByTestId("connection-lost")
    const statusRegion = screen.getByTestId("connection-reconnected")
    expect(alertRegion).toHaveAttribute("aria-live", "assertive")
    expect(statusRegion).toHaveAttribute("aria-live", "polite")
    expect(alertRegion).toBeEmptyDOMElement()

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    await waitFor(() => expect(alertRegion).toHaveTextContent("Connection lost"))
    expect(statusRegion).toBeEmptyDOMElement()

    act(() => source().emit("open"))
    await waitFor(() => expect(statusRegion).toHaveTextContent("Reconnected"))
    // The same region nodes survive the switch; only their children change.
    expect(screen.getByTestId("connection-lost")).toBe(alertRegion)
    expect(screen.getByTestId("connection-reconnected")).toBe(statusRegion)
    expect(alertRegion).toBeEmptyDOMElement()
  })

  it("keeps focus on the notice action when the notice switches", async () => {
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    const lost = screen.getByTestId("connection-lost")
    await waitFor(() => expect(lost).toHaveTextContent("Connection lost"))
    const lostDismiss = within(lost).getByRole("button", { name: "Dismiss" })
    act(() => lostDismiss.focus())
    expect(lostDismiss).toHaveFocus()

    act(() => source().emit("open"))
    const back = screen.getByTestId("connection-reconnected")
    await waitFor(() => expect(back).toHaveTextContent("Reconnected"))
    expect(within(back).getByRole("button", { name: "Dismiss" })).toHaveFocus()
  })

  it("moves focus to the reconnect action when a focused sign-in button is replaced", async () => {
    setAuthMode("header")
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    const signIn = await screen.findByTestId("connection-sign-in")
    act(() => signIn.focus())
    expect(signIn).toHaveFocus()

    act(() => source().emit("open"))
    const back = screen.getByTestId("connection-reconnected")
    await waitFor(() => expect(back).toHaveTextContent("Reconnected"))
    expect(within(back).getByRole("button", { name: "Dismiss" })).toHaveFocus()
  })

  it("returns focus to the composer after dismissing the notice", async () => {
    const user = userEvent.setup()
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    act(() => source().emit("open"))
    act(() => source().emit("error"))
    await waitFor(() =>
      expect(screen.getByTestId("connection-lost")).toHaveTextContent("Connection lost"),
    )

    const composer = screen.getByTestId("composer")
    act(() => composer.focus())
    await user.tab({ shift: true })
    expect(screen.getByRole("button", { name: "Dismiss" })).toHaveFocus()

    await user.click(screen.getByRole("button", { name: "Dismiss" }))
    expect(composer).toHaveFocus()
  })

  it("does not steal focus when a notice appears while the composer has it", async () => {
    renderChat()
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledTimes(1))

    const composer = screen.getByTestId("composer")
    act(() => composer.focus())
    act(() => source().emit("error"))
    await waitFor(() =>
      expect(screen.getByTestId("connection-lost")).toHaveTextContent("Connection lost"),
    )
    expect(composer).toHaveFocus()
  })

  it("shows the outage notice on the landing page without an active session", async () => {
    renderLanding()

    act(() => source().emit("error"))

    await waitFor(() =>
      expect(screen.getByTestId("connection-lost")).toHaveTextContent(
        "Connection lost — reconnecting…",
      ),
    )
  })

  it("keeps the empty notice regions out of the landing column", async () => {
    renderLanding()
    const lost = screen.getByTestId("connection-lost")
    const back = screen.getByTestId("connection-reconnected")

    // Empty regions are out of flow, so the column's flex gap does not count
    // them as items.
    expect(lost).toHaveClass("empty:absolute")
    expect(back).toHaveClass("empty:absolute")

    act(() => source().emit("error"))
    await waitFor(() => expect(lost).toHaveTextContent("Connection lost"))
    // A visible notice is one normal flex item again.
    expect(lost).not.toHaveClass("empty:absolute")
    expect(back).toHaveClass("empty:absolute")
  })
})
