import type { SessionInfo } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { ChatMenu } from "../src/chat/ChatMenu"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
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
  renameSession: vi.fn(),
  deleteSession: vi.fn(),
  setSessionFlags: vi.fn(),
  prompt: vi.fn(),
  interrupt: vi.fn(),
  listPermissions: vi.fn(async () => []),
  replyPermission: vi.fn(async () => undefined),
  listForms: vi.fn(async () => []),
  replyForm: vi.fn(async () => undefined),
  models: vi.fn(async () => []),
  agents: vi.fn(async () => []),
  info: vi.fn(async () => ({
    dictation: { enabled: false, maxSeconds: 60, maxBytes: 1024 },
  })),
}))

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

vi.mock("../src/api/client", () => ({ api: mocks }))

vi.mock("../src/auth/provider", () => {
  const useAuth = () => ({
    status: "authenticated",
    user: "tester",
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  })
  return { useAuth, useAuthOrNull: useAuth }
})

type Listener = (event: MessageEvent) => void

class FakeEventSource {
  static instances: FakeEventSource[] = []
  private listeners = new Map<string, Set<Listener>>()

  constructor() {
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
  close(): void {}
  emit(type: string, data: Record<string, unknown>): void {
    const envelope = { id: `evt_${type}`, created: 1, type, data }
    for (const listener of this.listeners.get(type) ?? []) {
      listener({ data: JSON.stringify(envelope) } as MessageEvent)
    }
  }
}

function session(title: string): SessionInfo {
  return {
    id: "ses_1", title, directory: "/workspace", created: 1, updated: 1,
    pinned: false, archived: false, paused: false,
  }
}

function LocationProbe() {
  const location = useLocation()
  return <output data-testid="location">{location.pathname}</output>
}

function renderApp() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/c/ses_1"]}>
          <SessionsProvider>
            <EventStreamProvider>
              <SessionSidebar />
              <LocationProbe />
              <Routes>
                <Route path="/" element={<p>home</p>} />
                <Route path="/c/:sessionId" element={<ChatPage />} />
              </Routes>
            </EventStreamProvider>
          </SessionsProvider>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listSessions.mockResolvedValue([session("Old title")])
  mocks.setSessionFlags.mockResolvedValue(session("Old title"))
  mocks.listMessages.mockResolvedValue([])
  mocks.listInbox.mockResolvedValue([])
  mocks.listPermissions.mockResolvedValue([])
  mocks.listForms.mockResolvedValue([])
  mocks.chatFiles.mockResolvedValue({
    files: [],
    quota: { usedBytes: 0, quotaBytes: 1024, totalUsedBytes: 0, totalQuotaBytes: 4096 },
  })
  mocks.info.mockResolvedValue({
    dictation: { enabled: false, maxSeconds: 60, maxBytes: 1024 },
  })
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("chat rename", () => {
  it("updates the sidebar and the heading with the stored title", async () => {
    const user = userEvent.setup()
    mocks.renameSession.mockResolvedValue(session("New title"))
    renderApp()

    const sidebar = await screen.findByRole("complementary")
    expect(within(sidebar).getByText("Old title")).toBeInTheDocument()
    expect(await screen.findByRole("heading", { level: 1, name: "Old title" })).toBeInTheDocument()

    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-rename"))
    const input = screen.getByLabelText("Chat title")
    expect(input).toHaveValue("Old title")

    await user.clear(input)
    await user.type(input, "New title")
    await user.click(screen.getByTestId("chat-rename-save"))

    await waitFor(() =>
      expect(mocks.renameSession).toHaveBeenCalledWith("ses_1", "New title"),
    )
    await waitFor(() =>
      expect(screen.getByRole("heading", { level: 1, name: "New title" })).toBeInTheDocument(),
    )
    expect(within(sidebar).getByText("New title")).toBeInTheDocument()
    expect(within(sidebar).queryByText("Old title")).toBeNull()
  })

  it("cancels the inline prompt with the old title intact", async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByRole("heading", { level: 1, name: "Old title" })

    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-rename"))
    await user.type(screen.getByLabelText("Chat title"), " ignored")
    await user.click(screen.getByTestId("chat-rename-cancel"))

    expect(screen.queryByLabelText("Chat title")).toBeNull()
    expect(mocks.renameSession).not.toHaveBeenCalled()
    expect(screen.getByRole("heading", { level: 1, name: "Old title" })).toBeInTheDocument()
  })
})

describe("chat delete", () => {
  it("asks for confirmation, removes the chat and goes home", async () => {
    const user = userEvent.setup()
    mocks.deleteSession.mockResolvedValue(undefined)
    renderApp()
    const sidebar = await screen.findByRole("complementary")
    await within(sidebar).findByText("Old title")

    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-delete"))
    expect(screen.getByTestId("chat-delete-confirm")).toBeInTheDocument()
    expect(screen.getByText("Delete this chat? This cannot be undone.")).toBeInTheDocument()

    // Cancel leaves the chat alone and returns to the action list.
    await user.click(screen.getByTestId("chat-delete-cancel"))
    expect(screen.queryByTestId("chat-delete-confirm")).toBeNull()
    expect(mocks.deleteSession).not.toHaveBeenCalled()

    await user.click(screen.getByTestId("chat-delete"))
    await user.click(screen.getByTestId("chat-delete-confirm-button"))

    await waitFor(() => expect(mocks.deleteSession).toHaveBeenCalledWith("ses_1"))
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/))
    expect(within(sidebar).queryByText("Old title")).toBeNull()
    expect(screen.getByText("home")).toBeInTheDocument()
  })
})

describe("chat pin", () => {
  it("pins from the menu into the sidebar Pinned section without a reload", async () => {
    const user = userEvent.setup()
    mocks.setSessionFlags.mockResolvedValue({ ...session("Old title"), pinned: true })
    renderApp()

    const sidebar = await screen.findByRole("complementary")
    await within(sidebar).findByText("Old title")

    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-pin"))

    await waitFor(() => expect(mocks.setSessionFlags).toHaveBeenCalledWith("ses_1", { pinned: true }))
    await waitFor(() =>
      expect(screen.getByTestId("chat-menu-status")).toHaveTextContent("Chat pinned."),
    )
    const pinnedList = within(sidebar).getByTestId("sidebar-pinned-list")
    expect(within(pinnedList).getByText("Old title")).toBeVisible()
    expect(within(sidebar).getAllByTestId("session-item")).toHaveLength(1)
    expect(within(sidebar).queryByLabelText("Chat sessions")).toBeNull()

    // The menu label switches with the stored state.
    await user.click(await screen.findByTestId("chat-menu"))
    expect(screen.getByTestId("chat-pin")).toHaveTextContent("Unpin chat")
  })

  it("shows the failure in the menu when pinning is refused", async () => {
    const user = userEvent.setup()
    mocks.setSessionFlags.mockRejectedValue(new Error("unsupported"))
    renderApp()
    await screen.findByRole("heading", { level: 1, name: "Old title" })

    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(screen.getByTestId("chat-pin"))

    expect(await screen.findByRole("alert")).toHaveTextContent("The chat could not be pinned.")
  })

  it("omits the pin item when the host cannot pin", async () => {
    const user = userEvent.setup()
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter>
            <ChatMenu
              title="Live chat"
              messages={[]}
              pinSupported={false}
              onSetPinned={() => Promise.resolve(true)}
            />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )

    await user.click(await screen.findByTestId("chat-menu"))
    expect(screen.queryByTestId("chat-pin")).toBeNull()
    expect(screen.getByTestId("chat-download")).toBeVisible()
  })
})


describe("chat archive", () => {
  it("gates the confirm on the acknowledgement and cancels with focus restored", async () => {
    const user = userEvent.setup()
    renderApp()
    await screen.findByRole("heading", { level: 1, name: "Old title" })
    const trigger = await screen.findByTestId("chat-menu")

    await user.click(trigger)
    await user.click(await screen.findByTestId("chat-archive"))

    const dialog = await screen.findByTestId("chat-archive-dialog")
    expect(within(dialog).getByText(/Archive Old title\?/)).toBeVisible()
    expect(document.activeElement).toBe(screen.getByTestId("chat-archive-ack"))
    expect(screen.getByTestId("chat-archive-confirm")).toBeDisabled()
    expect(mocks.setSessionFlags).not.toHaveBeenCalled()

    await user.click(screen.getByTestId("chat-archive-ack"))
    expect(screen.getByTestId("chat-archive-confirm")).toBeEnabled()
    expect(screen.getByTestId("chat-archive-confirm")).toHaveAttribute("aria-describedby", "chat-archive-ack-label")
    expect(document.getElementById("chat-archive-ack-label")).toHaveTextContent("I understand this chat will be archived")

    // #213: cancelling backs out one layer; the menu stays open on the list.
    await user.click(screen.getByTestId("chat-archive-cancel"))
    expect(screen.queryByTestId("chat-archive-dialog")).toBeNull()
    const panel = screen.getByTestId("chat-menu-panel")
    expect(panel).toBeVisible()
    expect(panel.contains(document.activeElement)).toBe(true)
    expect(mocks.setSessionFlags).not.toHaveBeenCalled()

    // Escape takes the same path: the dialog closes, the menu stays open.
    await user.click(screen.getByTestId("chat-archive"))
    expect(await screen.findByTestId("chat-archive-dialog")).toBeVisible()
    await user.keyboard("{Escape}")
    expect(screen.queryByTestId("chat-archive-dialog")).toBeNull()
    expect(screen.getByTestId("chat-menu-panel").contains(document.activeElement)).toBe(true)
  })

  it("ignores Escape while the archive write is in flight", async () => {
    const user = userEvent.setup()
    let finish!: (value: SessionInfo) => void
    mocks.setSessionFlags.mockImplementation(() => new Promise<SessionInfo>((resolve) => { finish = resolve }))
    renderApp()
    await screen.findByRole("heading", { level: 1, name: "Old title" })
    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(await screen.findByTestId("chat-archive"))
    await user.click(screen.getByTestId("chat-archive-ack"))
    await user.click(screen.getByTestId("chat-archive-confirm"))
    expect(screen.getByTestId("chat-archive-confirm")).toBeDisabled()
    await user.keyboard("{Escape}")
    expect(screen.getByTestId("chat-archive-dialog")).toBeVisible()
    finish({ ...session("Old title"), archived: true })
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/))
  })

  it("archives after acknowledgement, leaves the sidebar and goes home", async () => {
    const user = userEvent.setup()
    mocks.setSessionFlags.mockResolvedValue({ ...session("Old title"), archived: true })
    renderApp()
    const sidebar = await screen.findByRole("complementary")
    await within(sidebar).findByText("Old title")

    await user.click(await screen.findByTestId("chat-menu"))
    await user.click(await screen.findByTestId("chat-archive"))
    await user.click(screen.getByTestId("chat-archive-ack"))
    await user.click(screen.getByTestId("chat-archive-confirm"))

    await waitFor(() =>
      expect(mocks.setSessionFlags).toHaveBeenCalledWith("ses_1", { archived: true }),
    )
    await waitFor(() => expect(screen.getByTestId("location")).toHaveTextContent(/^\/$/))
    expect(within(sidebar).queryByText("Old title")).toBeNull()
  })
})
