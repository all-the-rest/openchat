import type { PermissionRequest, SessionInfo } from "@openchat/contracts"
import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { EventStreamProvider } from "../src/api/events"
import { ApiError } from "../src/api/transport"
import { PermissionCard } from "../src/chat/PermissionCard"
import { isPermissionDenial, usePermissions, type PermissionValue } from "../src/chat/permissions"
import { SessionsProvider } from "../src/chat/sessions"
import { I18nProvider } from "../src/i18n/provider"
import { ChatPage } from "../src/pages/ChatPage"
import { ThemeProvider } from "../src/theme/provider"
import { FakeEventSource, latestEventSource } from "./fake-event-source"

const mocks = vi.hoisted(() => ({
  listMessages: vi.fn(async () => []),
  listInbox: vi.fn(async () => []),
  listSessions: vi.fn(async (): Promise<SessionInfo[]> => []),
  chatFiles: vi.fn(async () => ({
    files: [],
    quota: { usedBytes: 0, quotaBytes: 1024, totalUsedBytes: 0, totalQuotaBytes: 4096 },
  })),
  listPermissions: vi.fn(async (): Promise<PermissionRequest[]> => []),
  replyPermission: vi.fn(async () => undefined),
  listForms: vi.fn(async () => []),
  replyForm: vi.fn(async () => undefined),
  prompt: vi.fn(async () => ({ ok: true, messageID: "msg_1" })),
  info: vi.fn(async () => ({
    dictation: { enabled: false, maxSeconds: 60, maxBytes: 1024 },
  })),
  models: vi.fn(async () => []),
  agents: vi.fn(async () => []),
}))

vi.mock("../src/chat/message-pages", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/chat/message-pages")>()
  return { ...actual, listMessagePage: async (id: string) => ({ messages: await Reflect.apply(mocks.listMessages, undefined, [id]), nextBefore: null }) }
})

vi.mock("../src/api/client", () => ({ api: mocks }))

function source(): FakeEventSource {
  return latestEventSource()
}

const request = {
  id: "per_1",
  sessionID: "ses_1",
  tool: "bash",
  action: "Run pnpm test",
  resources: ["pnpm test"],
}

const sessionRow = (paused: boolean): SessionInfo => ({
  id: "ses_1", title: "Chat", directory: "/workspace", created: 1, updated: 1,
  pinned: false, archived: false, paused,
})

const value: PermissionValue = {
  requests: [request],
  pending: true,
  busy: false,
  failure: false,
  reply: vi.fn(async () => true),
}

function withI18n(children: ReactNode) {
  return <I18nProvider initialLocale="en">{children}</I18nProvider>
}

function renderChat() {
  return render(
    withI18n(
      <ThemeProvider initialTheme="dark">
        <SessionsProvider>
          <EventStreamProvider>
            <MemoryRouter initialEntries={["/c/ses_1"]}>
              <Routes>
                <Route path="/c/:sessionId" element={<ChatPage />} />
              </Routes>
            </MemoryRouter>
          </EventStreamProvider>
        </SessionsProvider>
      </ThemeProvider>,
    ),
  )
}

beforeEach(() => {
  FakeEventSource.instances = []
  vi.stubGlobal("EventSource", FakeEventSource)
  for (const mock of Object.values(mocks)) mock.mockReset()
  mocks.listMessages.mockResolvedValue([])
  mocks.listInbox.mockResolvedValue([])
  mocks.listSessions.mockResolvedValue([])
  mocks.listPermissions.mockResolvedValue([])
  mocks.replyPermission.mockResolvedValue(undefined)
  models(mocks)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

// The catalogue mocks are shared with the completion slice; keep their shape.
function models(target: typeof mocks): void {
  target.models.mockResolvedValue([])
  target.agents.mockResolvedValue([])
  target.info.mockResolvedValue({
    dictation: { enabled: false, maxSeconds: 60, maxBytes: 1024 },
  })
  target.chatFiles.mockResolvedValue({
    files: [],
    quota: { usedBytes: 0, quotaBytes: 1024, totalUsedBytes: 0, totalQuotaBytes: 4096 },
  })
}

describe("permission card", () => {
  it("shows the tool, the request and three decision buttons", () => {
    render(withI18n(<PermissionCard value={value} />))
    expect(screen.getByText("Permission required")).toBeInTheDocument()
    expect(screen.getByText("bash requests:")).toBeInTheDocument()
    expect(screen.getByText("Run pnpm test")).toBeInTheDocument()
    expect(screen.getByText("Resources: pnpm test")).toBeInTheDocument()
    expect(screen.getByTestId("permission-allow-once")).toBeInTheDocument()
    expect(screen.getByTestId("permission-allow-always")).toBeInTheDocument()
    expect(screen.getByTestId("permission-deny")).toBeInTheDocument()
  })

  it("shows the exact standing rule next to the always choice", () => {
    render(withI18n(<PermissionCard value={value} />))
    expect(screen.getByTestId("permission-standing-rule")).toHaveTextContent(
      "Always allow: bash on pnpm test",
    )
  })

  it("keeps the generic note when the request shows no resource", () => {
    render(
      withI18n(
        <PermissionCard value={{ ...value, requests: [{ ...request, resources: [] }] }} />,
      ),
    )
    expect(screen.getByTestId("permission-standing-rule")).toHaveTextContent(
      "host derives the pattern from this exact request",
    )
    expect(screen.getByTestId("permission-standing-rule")).toHaveTextContent(
      "review the created rules afterwards in Settings under Custom rules",
    )
  })

  it.each([
    ["derivable", request],
    ["caveat", { ...request, tool: "code", resources: [] }],
  ])("attaches standing-rule text only to always (%s)", (_name, request) => {
    render(withI18n(<PermissionCard value={{ ...value, requests: [request] }} />))
    const once = screen.getByTestId("permission-allow-once")
    const always = screen.getByTestId("permission-allow-always")
    const rule = screen.getByTestId("permission-standing-rule")
    expect(rule.parentElement).toBe(always.parentElement)
    expect(once.parentElement).not.toContainElement(rule)
    expect(once).not.toHaveAttribute("aria-describedby")
    expect(always).toHaveAttribute("aria-describedby", rule.id)
  })

  it("shows the code caveat instead of the generic note for a code request", () => {
    render(withI18n(<PermissionCard value={{ ...value, requests: [{ ...request, tool: "code", resources: [] }] }} />))
    expect(screen.getByTestId("permission-standing-rule")).toHaveTextContent("no standing rule is created for code tools")
  })

  it("names every caveat note in the dialog description, without duplicates", () => {
    const requests = [
      { ...request, tool: "code", resources: [] },
      { ...request, id: "per_2", action: "Write a file", resources: ["x".repeat(300)] },
      { ...request, id: "per_3", action: "Read a file", tool: "bash", resources: ["ok.md"] },
    ]
    render(withI18n(<PermissionCard value={{ ...value, requests }} />))
    const card = screen.getByTestId("permission-card")
    const tokens = (card.getAttribute("aria-describedby") ?? "").split(" ")
    expect(tokens[0]).toBeTruthy()
    expect(screen.getByText("Run pnpm test")).toHaveAttribute("id", tokens[0]!)
    // Standing tokens for the two caveat requests, none for the normal one.
    expect(tokens).toHaveLength(3)
    expect(new Set(tokens).size).toBe(tokens.length)
    const notes = screen.getAllByTestId("permission-standing-rule")
    expect(tokens.slice(1)).toEqual(notes.slice(0, 2).map((note) => note.id))
  })

  it("keeps every decision in the tab order and replies with the chosen one", async () => {
    const user = userEvent.setup()
    const reply = vi.fn(async () => true)
    render(withI18n(<PermissionCard value={{ ...value, reply }} />))

    await user.tab()
    expect(screen.getByTestId("permission-allow-once")).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId("permission-allow-always")).toHaveFocus()
    await user.tab()
    expect(screen.getByTestId("permission-deny")).toHaveFocus()
    await user.keyboard("{Enter}")

    expect(reply).toHaveBeenCalledWith("per_1", "deny")
    expect(screen.getByTestId("permission-allow-once")).toBeInTheDocument()
  })

  it("loads a pending request and removes it on a replied event", async () => {
    mocks.listPermissions.mockResolvedValue([request])
    function Probe() {
      const permissions = usePermissions("ses_1")
      return <span data-testid="count">{permissions.requests.length}</span>
    }
    render(
      withI18n(
        <EventStreamProvider>
          <Probe />
        </EventStreamProvider>,
      ),
    )

    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("1"))
    source().emit("permission.replied", { sessionID: "ses_1", requestID: "per_1" })
    await waitFor(() => expect(screen.getByTestId("count")).toHaveTextContent("0"))
  })
})

describe("permission and sending", () => {
  it("blocks the composer until the ask is answered and notes a denial", async () => {
    const user = userEvent.setup()
    renderChat()
    await waitFor(() => expect(source()).toBeDefined())
    await user.type(screen.getByTestId("composer"), "hello")
    expect(screen.getByTestId("send")).toBeEnabled()

    source().emit("permission.asked", {
      sessionID: "ses_1",
      id: "per_1",
      tool: "bash",
      action: "Run pnpm test",
      resources: ["pnpm test"],
    })
    const card = await screen.findByTestId("permission-card")
    expect(card).toBeInTheDocument()
    expect(screen.getByTestId("send")).toBeDisabled()

    await user.click(screen.getByTestId("permission-deny"))
    await waitFor(() =>
      expect(mocks.replyPermission).toHaveBeenCalledWith("ses_1", "per_1", "deny"),
    )

    source().emit("permission.replied", {
      sessionID: "ses_1",
      requestID: "per_1",
      decision: "deny",
    })
    await waitFor(() => expect(screen.queryByTestId("permission-card")).not.toBeInTheDocument())
    expect(screen.getByTestId("send")).toBeEnabled()
    expect(await screen.findByText("Denied bash")).toBeInTheDocument()
  })

  it("maps a paused send refusal to paused copy and keeps the draft", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([sessionRow(true)])
    mocks.prompt.mockRejectedValue(new ApiError(409, "session is paused", "conflict"))
    renderChat()
    expect(await screen.findByTestId("chat-paused-hint")).toBeVisible()
    await user.type(screen.getByTestId("composer"), "hello while paused")
    await user.click(screen.getByTestId("send"))
    expect(
      await screen.findByText("The chat is paused, so the message was not sent. Resume the chat to send it."),
    ).toBeVisible()
    expect(screen.getByTestId("composer")).toHaveValue("hello while paused")
  })

  it("keeps an active-run 409 generic when the chat is not paused", async () => {
    const user = userEvent.setup()
    mocks.listSessions.mockResolvedValue([sessionRow(false)])
    mocks.prompt.mockRejectedValue(new ApiError(409, "a run is already active", "conflict"))
    renderChat()
    await screen.findByRole("heading", { name: "Chat" })
    expect(screen.queryByTestId("chat-paused-hint")).toBeNull()
    await user.type(screen.getByTestId("composer"), "hello during run")
    await user.click(screen.getByTestId("send"))
    expect(await screen.findByText("Your message could not be sent.")).toBeVisible()
    expect(
      screen.queryByText(/chat is paused, so the message was not sent/),
    ).toBeNull()
  })
})


describe("permission denial notices", () => {
  it("renders exactly one denial notice per request id across duplicate replies", async () => {
    renderChat()
    await waitFor(() => expect(source()).toBeDefined())
    act(() =>
      source().emit("permission.asked", {
        sessionID: "ses_1",
        id: "per_1",
        tool: "bash",
        action: "Run pnpm test",
        resources: ["pnpm test"],
      }),
    )
    await screen.findByTestId("permission-card")
    act(() =>
      source().emit(
        "permission.replied",
        { sessionID: "ses_1", requestID: "per_1", decision: "deny" },
        "evt_reply_1",
      ),
    )
    await waitFor(() =>
      expect(screen.queryByTestId("permission-card")).not.toBeInTheDocument(),
    )
    await screen.findByText("Denied bash")
    act(() =>
      source().emit(
        "permission.replied",
        { sessionID: "ses_1", requestID: "per_1", decision: "deny" },
        "evt_reply_2",
      ),
    )
    expect(screen.getAllByText("Denied bash")).toHaveLength(1)
  })

  it("clears cards for expired or cancelled replies without a denial notice", async () => {
    renderChat()
    await waitFor(() => expect(source()).toBeDefined())
    act(() =>
      source().emit("permission.asked", {
        sessionID: "ses_1",
        id: "per_expired",
        tool: "bash",
        action: "Run pnpm test",
        resources: ["pnpm test"],
      }),
    )
    await screen.findByTestId("permission-card")
    act(() =>
      source().emit("permission.replied", {
        sessionID: "ses_1",
        requestID: "per_expired",
        outcome: "expired",
      }),
    )
    await waitFor(() =>
      expect(screen.queryByTestId("permission-card")).not.toBeInTheDocument(),
    )
    expect(screen.queryByText("Denied bash")).not.toBeInTheDocument()

    act(() =>
      source().emit("permission.asked", {
        sessionID: "ses_1",
        id: "per_cancelled",
        tool: "bash",
        action: "Run pnpm test",
        resources: ["pnpm test"],
      }),
    )
    await screen.findByTestId("permission-card")
    act(() =>
      source().emit("permission.replied", {
        sessionID: "ses_1",
        requestID: "per_cancelled",
        decision: "deny",
        outcome: "cancelled",
      }),
    )
    await waitFor(() =>
      expect(screen.queryByTestId("permission-card")).not.toBeInTheDocument(),
    )
    expect(screen.queryByText("Denied bash")).not.toBeInTheDocument()
  })

  it("refreshes the paused flag when session.updated names the paused field", async () => {
    const base = sessionRow(false)
    mocks.listSessions.mockResolvedValueOnce([base]).mockResolvedValue([{ ...base, paused: true }])
    renderChat()
    expect(await screen.findByRole("heading", { name: "Chat" })).toBeVisible()
    expect(screen.queryByTestId("chat-paused-badge")).toBeNull()
    act(() => source().emit("session.updated", { sessionID: "ses_1", fields: ["paused"] }))
    expect(await screen.findByTestId("chat-paused-badge")).toBeVisible()
    expect(screen.getByTestId("chat-paused-hint")).toBeVisible()
  })

  it("only treats a real deny decision as a denial notice", () => {
    expect(isPermissionDenial({ decision: "deny" })).toBe(true)
    expect(isPermissionDenial({ decision: "deny", outcome: "expired" })).toBe(false)
    expect(isPermissionDenial({ decision: "deny", outcome: "cancelled" })).toBe(false)
    expect(isPermissionDenial({ decision: "once" })).toBe(false)
    expect(isPermissionDenial({ outcome: "expired" })).toBe(false)
  })
})
