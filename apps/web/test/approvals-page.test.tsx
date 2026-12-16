import { act, render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { PendingApprovalsResponse } from "@openchat/contracts"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/transport"
import { ApprovalsPage } from "../src/approvals/ApprovalsPage"
import { usePendingApprovals } from "../src/approvals/usePendingApprovals"
import { ApprovalsNavLink } from "../src/chat/ApprovalsNavLink"
import { SessionSidebar } from "../src/chat/SessionSidebar"
import { standingRuleCaveat } from "../src/chat/standingRule"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  pendingApprovals: vi.fn(),
  replyPermission: vi.fn(),
  markHandoffHandled: vi.fn(),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

vi.mock("../src/auth/provider", () => ({
  useAuth: () => ({
    status: "authenticated",
    user: "tester",
    signIn: vi.fn(),
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

vi.mock("../src/chat/sessions", () => ({
  useSessions: () => ({
    sessions: [],
    loading: false,
    failed: false,
    refresh: vi.fn(),
    create: vi.fn(),
    setFlags: vi.fn(),
  }),
}))

function wrap(children: React.ReactNode) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter>{children}</MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

function renderNavAt(pathname: string) {
  return render(
    <I18nProvider initialLocale="en">
      <MemoryRouter initialEntries={[pathname]}>
        <ApprovalsNavLink />
      </MemoryRouter>
    </I18nProvider>,
  )
}

const WITH_REQUEST: PendingApprovalsResponse = {
  requests: [
    {
      id: "per_1",
      sessionID: "ses_1",
      tool: "bash",
      action: "Create a draft file notes.md",
      resources: ["notes.md"],
      sessionTitle: "Draft chat",
    },
  ],
  handoffs: [],
  sessionsChecked: 1,
  sessionsFailed: 0,
  truncated: false,
  handoffsSupported: true,
}

const EMPTY: PendingApprovalsResponse = {
  ...WITH_REQUEST,
  requests: [],
}

describe("approvals queue", () => {
  it("renders the backend fields verbatim with a session link and the standing-rule note", async () => {
    mocks.pendingApprovals.mockResolvedValue(WITH_REQUEST)
    wrap(<ApprovalsPage />)

    const row = await screen.findByTestId("approval-request")
    expect(row).toHaveTextContent("bash requests:")
    // The backend action text is shown as-is — a draft request is never
    // reworded as a send approval.
    expect(row).toHaveTextContent("Create a draft file notes.md")
    expect(row).toHaveTextContent("Resources: notes.md")
    const link = screen.getByRole("link", { name: "Open chat Draft chat" })
    expect(link).toHaveAttribute("href", "/c/ses_1")
    expect(screen.getByText(/create standing rules from requests/)).toBeVisible()
    expect(screen.getByRole("button", { name: "Deny, bash, in Draft chat" })).toBeVisible()
    expect(screen.getByText("Denying a request executes nothing.")).toBeVisible()
  })

  it("deny sends the deny decision, re-reads, and claims no execution", async () => {
    const user = userEvent.setup()
    mocks.pendingApprovals
      .mockResolvedValueOnce(WITH_REQUEST)
      .mockResolvedValue(EMPTY)
    mocks.replyPermission.mockResolvedValue(undefined)
    wrap(<ApprovalsPage />)
    await screen.findByTestId("approval-request")

    await user.click(screen.getByRole("button", { name: "Deny, bash, in Draft chat" }))
    expect(mocks.replyPermission).toHaveBeenCalledWith("ses_1", "per_1", "deny")
    expect(await screen.findByText("Nothing is waiting")).toBeVisible()
    expect(screen.queryByTestId("approval-request")).toBeNull()
    await waitFor(() =>
      expect(screen.getByRole("heading", { name: "Approvals" })).toHaveFocus(),
    )
    // Success announces the specific outcome in the page status region.
    await waitFor(() =>
      expect(screen.getByTestId("approvals-status")).toHaveTextContent(
        "Denied: bash in Draft chat. Nothing was executed.",
      ),
    )
  })

  it("allow always sends the always decision", async () => {
    const user = userEvent.setup()
    mocks.pendingApprovals
      .mockResolvedValueOnce(WITH_REQUEST)
      .mockResolvedValue(EMPTY)
    mocks.replyPermission.mockResolvedValue(undefined)
    wrap(<ApprovalsPage />)
    await screen.findByTestId("approval-request")

    await user.click(screen.getByTestId("approval-allow-always"))
    expect(mocks.replyPermission).toHaveBeenCalledWith("ses_1", "per_1", "always")
    expect(await screen.findByText("Nothing is waiting")).toBeVisible()
  })

  it("marks a handoff handled and re-reads", async () => {
    const user = userEvent.setup()
    const withHandoff: PendingApprovalsResponse = {
      ...EMPTY,
      handoffs: [
        {
          id: "hand_1",
          sessionID: "ses_1",
          ruleID: "rule_1",
          tool: "write_file",
          status: "pending",
          detail: { tool: "write_file", resource: "notes.md" },
          createdAt: 1,
          handledAt: null,
          sessionTitle: "Draft chat",
        },
      ],
    }
    mocks.pendingApprovals
      .mockResolvedValueOnce(withHandoff)
      .mockResolvedValue(EMPTY)
    mocks.markHandoffHandled.mockResolvedValue(undefined)
    wrap(<ApprovalsPage />)

    expect(await screen.findByTestId("approval-handoff")).toHaveTextContent("write_file")
    expect(screen.getByText(/was not executed/)).toBeVisible()
    await user.click(screen.getByTestId("handoff-mark-handled"))
    expect(mocks.markHandoffHandled).toHaveBeenCalledWith("ses_1", "hand_1")
    expect(await screen.findByText("Nothing is waiting")).toBeVisible()
  })

  it("shows the truncation note when the session cap hid older chats", async () => {
    mocks.pendingApprovals.mockResolvedValue({ ...EMPTY, sessionsChecked: 50, truncated: true })
    wrap(<ApprovalsPage />)
    expect(
      await screen.findByText(/Only the 50 most recently updated chats were checked/),
    ).toBeVisible()
  })

  it("shows the code standing-rule caveat before the always click", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, tool: "code", resources: [] }],
    })
    wrap(<ApprovalsPage />)
    const caveat = await screen.findByTestId("approval-standing-caveat")
    expect(caveat).toHaveTextContent("no standing rule is created for code tools")
  })

  it("shows the resource caveat when a present resource cannot ground a rule", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, resources: ["x".repeat(300)] }],
    })
    wrap(<ApprovalsPage />)
    expect(await screen.findByTestId("approval-standing-caveat")).toHaveTextContent(
      "resource this rule would be derived from is empty or too long",
    )
  })

  it("ignores a later empty resource: derivation grounds on the first resource only", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, resources: ["valid.md", ""] }],
    })
    wrap(<ApprovalsPage />)
    await screen.findByTestId("approval-request")
    expect(screen.queryByTestId("approval-standing-caveat")).toBeNull()
  })

  it("pins the first-resource standing-rule boundary in code points", () => {
    expect(standingRuleCaveat({ tool: "bash", resources: [""] })).toBe("resource")
    expect(standingRuleCaveat({ tool: "bash", resources: ["x".repeat(256)] })).toBeNull()
    expect(standingRuleCaveat({ tool: "bash", resources: ["x".repeat(257)] })).toBe("resource")
    // Code points, not UTF-16 units: 256 astral chars are within the bound.
    expect(standingRuleCaveat({ tool: "bash", resources: ["😀".repeat(256)] })).toBeNull()
    expect(standingRuleCaveat({ tool: "bash", resources: ["😀".repeat(257)] })).toBe("resource")
  })

  it("keeps the partial-failure notice and drops the nothing-waiting claim", async () => {
    mocks.pendingApprovals.mockResolvedValue({ ...EMPTY, sessionsChecked: 1, sessionsFailed: 2 })
    wrap(<ApprovalsPage />)
    expect(await screen.findByTestId("approvals-partial")).toBeVisible()
    expect(
      screen.getAllByText("Some chats couldn't be checked — counts may be incomplete."),
    ).toHaveLength(1)
    expect(screen.queryByText("Nothing is waiting")).toBeNull()
  })

  it("reports a top-level malformed answer as a load failure, not an empty queue", async () => {
    mocks.pendingApprovals.mockResolvedValue({ requests: "bad" } as unknown as PendingApprovalsResponse)
    wrap(<ApprovalsPage />)
    expect(await screen.findByText("Approvals could not be loaded.")).toBeVisible()
    expect(screen.queryByText("Nothing is waiting")).toBeNull()
  })

  it("drops malformed rows and coerces resources instead of crashing", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [
        { ...WITH_REQUEST.requests[0]!, resources: [42, "notes.md"] },
        { id: "per_bad", sessionID: "ses_1", action: "missing tool" },
        null,
      ],
      handoffs: "bad",
    } as unknown as PendingApprovalsResponse)
    wrap(<ApprovalsPage />)
    const row = await screen.findByTestId("approval-request")
    expect(row).toHaveTextContent("Resources: notes.md")
    expect(screen.queryByText("missing tool")).toBeNull()
  })

  it("falls back to the untitled label in links and decision names", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, sessionTitle: "" }],
    })
    wrap(<ApprovalsPage />)
    await screen.findByTestId("approval-request")
    expect(screen.getByRole("link", { name: "Open chat Untitled" })).toBeVisible()
    expect(screen.getByRole("button", { name: "Deny, bash, in Untitled" })).toBeVisible()
  })

  it("returns focus to the pressed button and names the 429 wait on failure", async () => {
    const user = userEvent.setup()
    mocks.pendingApprovals.mockResolvedValue(WITH_REQUEST)
    mocks.replyPermission.mockRejectedValue(new ApiError(429, "slow down", "throttled", 12))
    wrap(<ApprovalsPage />)
    await screen.findByTestId("approval-request")
    const deny = screen.getByRole("button", { name: "Deny, bash, in Draft chat" })
    await user.click(deny)
    expect(await screen.findByText(/try again in 12 seconds/)).toBeVisible()
    // The row alert carries the failure; the polite status stays silent.
    expect(screen.getByTestId("approvals-status")).toHaveTextContent("")
    await waitFor(() => expect(deny).toHaveFocus())
  })

  it("queues a reload requested during an in-flight poll instead of dropping it", async () => {
    let resolveFirst: (value: PendingApprovalsResponse) => void = () => {}
    mocks.pendingApprovals
      .mockImplementationOnce(
        () =>
          new Promise<PendingApprovalsResponse>((resolve) => {
            resolveFirst = resolve
          }),
      )
      .mockResolvedValue(EMPTY)
    const baseline = mocks.pendingApprovals.mock.calls.length
    const { result } = renderHook(() => usePendingApprovals())
    let settled: Promise<void> | undefined
    act(() => {
      settled = result.current.reload()
    })
    resolveFirst(WITH_REQUEST)
    await settled
    expect(mocks.pendingApprovals.mock.calls.length).toBe(baseline + 2)
    expect(result.current.data?.requests).toEqual([])
  })

  it("marks the queue stale when a re-read fails but keeps the last data", async () => {
    mocks.pendingApprovals
      .mockResolvedValueOnce(WITH_REQUEST)
      .mockRejectedValueOnce(new Error("offline"))
    const { result } = renderHook(() => usePendingApprovals())
    await waitFor(() => expect(result.current.data?.requests).toHaveLength(1))
    await act(async () => {
      await result.current.reload()
    })
    expect(result.current.failed).toBe(true)
    expect(result.current.data?.requests).toHaveLength(1)
  })

  it("names the retry wait when marking a handoff handled is throttled", async () => {
    const user = userEvent.setup()
    mocks.pendingApprovals.mockResolvedValue({
      ...EMPTY,
      handoffs: [
        {
          id: "hand_1",
          sessionID: "ses_1",
          ruleID: "rule_1",
          tool: "write_file",
          status: "pending",
          detail: null,
          createdAt: 1,
          handledAt: null,
          sessionTitle: "Draft chat",
        },
      ],
    })
    mocks.markHandoffHandled.mockRejectedValue(new ApiError(429, "slow", "throttled", 5))
    wrap(<ApprovalsPage />)
    await screen.findByTestId("approval-handoff")
    await user.click(screen.getByTestId("handoff-mark-handled"))
    expect(await screen.findByText(/try again in 5 seconds/)).toBeVisible()
  })

  it("suppresses badge live announcements while the queue page owns them", async () => {
    mocks.pendingApprovals.mockResolvedValue(WITH_REQUEST)
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter initialEntries={["/approvals"]}>
            <ApprovalsPage />
            <SessionSidebar />
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )
    await screen.findByTestId("approval-request")
    expect(screen.getByTestId("nav-approvals-badge")).toBeVisible()
    expect(screen.getByTestId("nav-approvals-live")).not.toHaveAttribute("aria-live")
    // The suppressed span still names the link for assistive tech.
    expect(
      screen.getByRole("link", { name: /Approvals.*1 request waiting for approval/ }),
    ).toBeVisible()
  })

  it("suppresses badge live announcements on every router-matched queue URL variant", async () => {
    // React Router matches trailing-slash and case variants to /approvals.
    for (const pathname of ["/approvals/", "/APPROVALS", "/approvals//"]) {
      mocks.pendingApprovals.mockResolvedValue(WITH_REQUEST)
      const { unmount } = renderNavAt(pathname)
      expect(await screen.findByTestId("nav-approvals-badge")).toBeVisible()
      expect(screen.getByTestId("nav-approvals-live")).not.toHaveAttribute("aria-live")
      expect(
        screen.getByRole("link", { name: /Approvals.*1 request waiting for approval/ }),
      ).toBeVisible()
      unmount()
    }
  })

  it("qualifies the badge sentence as a floor during partial failures", async () => {
    mocks.pendingApprovals.mockResolvedValue({ ...WITH_REQUEST, sessionsFailed: 1 })
    wrap(<SessionSidebar />)
    expect(await screen.findByTestId("nav-approvals-badge")).toHaveTextContent("1")
    expect(screen.getByTestId("nav-approvals-live")).toHaveTextContent(
      "at least 1 request waiting for approval",
    )
  })

  it("puts the pending count on the sidebar nav entry as screen-reader text", async () => {
    mocks.pendingApprovals.mockResolvedValue(WITH_REQUEST)
    wrap(<SessionSidebar />)
    const badge = await screen.findByTestId("nav-approvals-badge")
    expect(badge).toHaveTextContent("1")
    // Off the queue route (wrap mounts at "/") the span stays the live announcer.
    expect(screen.getByTestId("nav-approvals-live")).toHaveAttribute("aria-live", "polite")
    expect(screen.getByTestId("nav-approvals-live")).toHaveTextContent(
      "1 request waiting for approval",
    )
    expect(
      screen.getByRole("link", { name: /Approvals.*1 request waiting for approval/ }),
    ).toBeVisible()
  })
})
