import type { Message, MessageStatus, SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
import { ThemeProvider } from "../src/theme/provider"

/** What each Rune island seat was last given, and its change handler. */
const rune = vi.hoisted(() => ({
  seen: [] as Array<{
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
    className?: string
  }>,
}))

// jsdom has no wasm: stand in for the island host and record what it is given.
// The Rune side reads these props in `apps/web-rune/src/message_actions.rs` and
// `apps/web-rune/src/composer_edit_notice.rs`;
// its rendering is covered by the Rust tests, the browser mirror by the e2e specs.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    onChange,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
    className?: string
  }) => {
    rune.seen.push({ island, props, onChange, className })
    if (island === "openchat-composer-edit-notice") {
      return (
        <div data-testid="rune-surface" data-rune-island={island}>
          <span>{String(props.label)}</span>
          <button
            type="button"
            data-testid="composer-edit-cancel"
            onClick={() => onChange?.({ action: "cancel", payload: {} })}
          >
            {String(props.cancelLabel)}
          </button>
        </div>
      )
    }
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

interface ActionsProps {
  align: string
  actions: Array<{ id: string; label: string }>
  branchCountText: string | null
  copiedText: string
}

function actionRows() {
  return rune.seen
    .filter((entry) => entry.island === "openchat-message-actions")
    .map((entry) => ({
      props: entry.props as unknown as ActionsProps,
      onChange: entry.onChange,
    }))
}

/** The latest row that offers `id` (the transcript rerenders many times). */
function actionRowWith(id: string) {
  const row = actionRows()
    .filter((entry) => entry.props.actions.some((action) => action.id === id))
    .at(-1)
  expect(row).toBeDefined()
  return row!
}

const mocks = vi.hoisted(() => ({
  listMessages: vi.fn(),
  listInbox: vi.fn(),
  cancelQueued: vi.fn(),
  listSessions: vi.fn(),
  chatFiles: vi.fn(),
  deleteChatFile: vi.fn(),
  chatFileDownloadUrl: vi.fn(),
  createSession: vi.fn(),
  forkSession: vi.fn(),
  prompt: vi.fn(),
  interrupt: vi.fn(),
  compact: vi.fn(),
  listPermissions: vi.fn(async () => []),
  replyPermission: vi.fn(async () => undefined),
  listForms: vi.fn(async () => []),
  replyForm: vi.fn(async () => undefined),
  models: vi.fn(async () => []),
  agents: vi.fn(async () => []),
  me: vi.fn(),
  login: vi.fn(),
  logout: vi.fn(),
  info: vi.fn(),
}))

vi.mock("../src/api/client", () => ({
  api: mocks,
  ApiError: class ApiError extends Error {},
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
}

function user(text: string, id = "msg_u"): Message {
  return {
    id,
    sessionID: "ses_1",
    role: "user",
    parts: [{ type: "text", id: `part_${id}`, text }],
    created: 1,
    status: "complete",
  }
}

function assistant(text: string, status: MessageStatus = "complete"): Message {
  return {
    id: "msg_a",
    sessionID: "ses_1",
    role: "assistant",
    parts: [{ type: "text", id: "part_a", text }],
    created: 2,
    status,
  }
}

function sessionInfo(
  id: string,
  title: string,
  branch?: { branchOf: string; branchBefore: string },
): SessionInfo {
  return {
    id, title, directory: "/workspace", created: 1, updated: 1,
    pinned: false, archived: false, paused: false, ...branch,
  }
}

function renderChat(sessionID = "ses_1") {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <SessionsProvider>
          <EventStreamProvider>
            <MemoryRouter initialEntries={[`/c/${sessionID}`]}>
              <Routes>
                <Route path="/c/:sessionId" element={<ChatPage />} />
              </Routes>
            </MemoryRouter>
          </EventStreamProvider>
        </SessionsProvider>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  rune.seen.length = 0
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  window.sessionStorage.clear()
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listInbox.mockResolvedValue([])
  mocks.listSessions.mockResolvedValue([sessionInfo("ses_1", "Parent chat")])
  mocks.chatFiles.mockResolvedValue({
    files: [],
    quota: { usedBytes: 0, quotaBytes: 1024, totalUsedBytes: 0, totalQuotaBytes: 4096 },
  })
  mocks.cancelQueued.mockResolvedValue(undefined)
  mocks.prompt.mockResolvedValue({ ok: true, messageID: "msg_reply" })
  mocks.interrupt.mockResolvedValue(undefined)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("editing a user message", () => {
  it("prefills the composer and restores the previous draft on cancel", async () => {
    const userEventSetup = userEvent.setup()
    mocks.listMessages.mockResolvedValue([user("original question"), assistant("answer")])
    renderChat()

    await screen.findByText("original question")
    const composer = screen.getByTestId("composer") as HTMLTextAreaElement
    await userEventSetup.type(composer, "unfinished draft")

    act(() => actionRowWith("edit").onChange?.({ action: "edit", payload: {} }))
    await waitFor(() => expect(composer).toHaveValue("original question"))
    expect(screen.getByTestId("composer-editing")).toHaveTextContent(
      "Editing a message. Sending creates a new branch.",
    )

    await userEventSetup.click(screen.getByTestId("composer-edit-cancel"))
    await waitFor(() => expect(composer).toHaveValue("unfinished draft"))
    expect(screen.queryByTestId("composer-editing")).toBeNull()
  })

  it("forks before the message, switches and sends the edited text", async () => {
    const userEventSetup = userEvent.setup()
    const fork = sessionInfo("ses_fork", "Parent chat", {
      branchOf: "ses_1",
      branchBefore: "msg_u",
    })
    mocks.listSessions
      .mockResolvedValueOnce([sessionInfo("ses_1", "Parent chat")])
      .mockResolvedValue([sessionInfo("ses_1", "Parent chat"), fork])
    mocks.listMessages.mockImplementation(async (id: string) =>
      id === "ses_1" ? [user("original question"), assistant("answer")] : [],
    )
    mocks.forkSession.mockResolvedValue(fork)
    renderChat()

    await screen.findByText("original question")
    act(() => actionRowWith("edit").onChange?.({ action: "edit", payload: {} }))
    const composer = screen.getByTestId("composer")
    await userEventSetup.clear(composer)
    await userEventSetup.type(composer, "edited question")
    await userEventSetup.click(screen.getByTestId("send"))

    await waitFor(() =>
      expect(mocks.forkSession).toHaveBeenCalledWith("ses_1", "msg_u"),
    )
    await waitFor(() => expect(mocks.listMessages).toHaveBeenCalledWith("ses_fork"))
    await waitFor(() =>
      expect(mocks.prompt).toHaveBeenCalledWith("ses_fork", { text: "edited question" }),
    )
    // The branch link replaces the subagent back link, and the title is kept.
    expect(await screen.findByTestId("branch-parent-link")).toHaveAttribute("href", "/c/ses_1")
    expect(screen.getByRole("heading", { name: "Parent chat" })).toBeInTheDocument()
    expect(screen.queryByTestId("parent-link")).toBeNull()
  })
})

describe("branching from a message", () => {
  it("forks before the message and navigates to the new branch", async () => {
    const fork = sessionInfo("ses_fork", "Parent chat", {
      branchOf: "ses_1",
      branchBefore: "msg_u",
    })
    mocks.listSessions
      .mockResolvedValueOnce([sessionInfo("ses_1", "Parent chat")])
      .mockResolvedValue([sessionInfo("ses_1", "Parent chat"), fork])
    mocks.listMessages.mockImplementation(async (id: string) =>
      id === "ses_1"
        ? [user("original question"), assistant("answer")]
        : [user("original question")],
    )
    mocks.forkSession.mockResolvedValue(fork)
    renderChat()

    await screen.findByText("answer")
    act(() => actionRowWith("branch").onChange?.({ action: "branch", payload: {} }))

    await waitFor(() =>
      expect(mocks.forkSession).toHaveBeenCalledWith("ses_1", "msg_u"),
    )
    const link = await screen.findByTestId("branch-parent-link")
    expect(link).toHaveAttribute("href", "/c/ses_1")
    expect(link).toHaveTextContent("Branch of Parent chat")
    expect(screen.getByRole("heading", { name: "Parent chat" })).toBeInTheDocument()
    // Only the history before the boundary is copied into the branch. The
    // transcript of the old chat is cleared in the session-switch effect, so
    // this settles a tick after the branch link appears.
    expect(await screen.findByText("original question")).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByText("answer")).toBeNull())
    expect(screen.queryByTestId("parent-link")).toBeNull()
  })

  it("shows how many branches a message has on the parent", async () => {
    mocks.listSessions.mockResolvedValue([
      sessionInfo("ses_1", "Parent chat"),
      sessionInfo("ses_fork", "Parent chat", { branchOf: "ses_1", branchBefore: "msg_u" }),
    ])
    mocks.listMessages.mockResolvedValue([user("original question"), assistant("answer")])
    renderChat()

    await waitFor(() => {
      const counts = actionRows().filter((entry) => entry.props.branchCountText !== null)
      expect(counts.at(-1)?.props.branchCountText).toBe("1 branch")
    })
    // Only the user message carries the count; the assistant row does not.
    const userRows = actionRows().filter((entry) => entry.props.align === "end")
    const assistantRows = actionRows().filter((entry) => entry.props.align === "start")
    expect(userRows.at(-1)?.props.branchCountText).toBe("1 branch")
    expect(assistantRows.at(-1)?.props.branchCountText).toBeNull()
  })
})

describe("continue and retry", () => {
  it("sends the continue prompt from the last assistant message", async () => {
    mocks.listMessages.mockResolvedValue([
      user("original question"),
      assistant("half an answer", "stopped"),
    ])
    renderChat()

    await screen.findByText("half an answer")
    act(() => actionRowWith("continue").onChange?.({ action: "continue", payload: {} }))

    await waitFor(() =>
      expect(mocks.prompt).toHaveBeenCalledWith("ses_1", { text: "continue" }),
    )
  })

  it("re-sends the last user message on retry of a failed turn", async () => {
    mocks.listMessages.mockResolvedValue([
      user("original question"),
      assistant("half an answer", "error"),
    ])
    renderChat()

    await screen.findByText("half an answer")
    act(() => actionRowWith("retry").onChange?.({ action: "retry", payload: {} }))

    await waitFor(() =>
      expect(mocks.prompt).toHaveBeenCalledWith("ses_1", { text: "original question" }),
    )
  })
})
