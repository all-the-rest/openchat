import type { Message, SessionInfo } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listInbox: vi.fn(),
  listSessions: vi.fn(),
  listPermissions: vi.fn(),
  listForms: vi.fn(),
  chatFiles: vi.fn(),
  jobs: vi.fn(),
  models: vi.fn(),
  agents: vi.fn(),
}))

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {},
}))

/** The menu is the seat of rename/archive/delete; a marker makes its absence testable. */
vi.mock("../src/chat/ChatMenu", () => ({
  ChatMenu: () => <div data-testid="session-menu">session menu</div>,
}))

class FakeEventSource {
  addEventListener() {}
  removeEventListener() {}
  close() {}
}

const session: SessionInfo = {
  id: "ses_1",
  title: "Mia",
  directory: "/workspace",
  created: 1,
  updated: 1,
  pinned: false,
  archived: false,
  paused: false,
}

function renderChat(sessionActions?: "session" | "companion") {
  render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <SessionsProvider>
          <EventStreamProvider>
            <MemoryRouter initialEntries={["/agent/c1"]}>
              <Routes>
                <Route
                  path="/agent/:companionId"
                  element={<ChatPage sessionID="ses_1" sessionActions={sessionActions} />}
                />
              </Routes>
            </MemoryRouter>
          </EventStreamProvider>
        </SessionsProvider>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeEventSource)
  mocks.listMessages.mockResolvedValue([] as Message[])
  mocks.listInbox.mockResolvedValue([])
  mocks.listSessions.mockResolvedValue([session])
  mocks.listPermissions.mockResolvedValue([])
  mocks.listForms.mockResolvedValue([])
  mocks.chatFiles.mockResolvedValue({ files: [], usage: null })
  mocks.jobs.mockResolvedValue([])
  mocks.models.mockResolvedValue([])
  mocks.agents.mockResolvedValue([])
})

afterEach(() => {
  vi.unstubAllGlobals()
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("Companion chat session actions", () => {
  it("keeps the standard session menu for ordinary chats", async () => {
    renderChat("session")
    expect(await screen.findByTestId("session-menu")).toBeVisible()
  })

  it("offers no destructive session action on a Companion session", async () => {
    renderChat("companion")

    expect(await screen.findByRole("heading", { name: "Mia" })).toBeVisible()
    await waitFor(() => expect(screen.queryByTestId("session-menu")).toBeNull())
    expect(screen.queryByRole("button", { name: /delete/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /archive/i })).toBeNull()
    expect(screen.queryByRole("button", { name: /rename/i })).toBeNull()
  })
})
