/**
 * Request age/expiry (#110): rendering is split from the main queue page test
 * to keep both files under the first-party file-length ceiling.
 */
import { render, screen } from "@testing-library/react"
import type { PendingApprovalsResponse } from "@openchat/contracts"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApprovalsPage } from "../src/approvals/ApprovalsPage"
import { normalizePendingApprovals } from "../src/approvals/usePendingApprovals"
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

function renderPage(data: PendingApprovalsResponse) {
  mocks.pendingApprovals.mockResolvedValue(data)
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter><ApprovalsPage /></MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

const WITH_REQUEST: PendingApprovalsResponse = {
  requests: [{
    id: "per_1",
    sessionID: "ses_1",
    tool: "bash",
    action: "Create a draft file notes.md",
    resources: ["notes.md"],
    sessionTitle: "Draft chat",
  }],
  handoffs: [],
  sessionsChecked: 1,
  sessionsFailed: 0,
  truncated: false,
  handoffsSupported: true,
}

/** Pinned clock: the relative-time assertions must not flip at a minute boundary. */
const NOW = Date.UTC(2026, 11, 17, 12, 0, 0)

describe("approval request age and expiry", () => {
  beforeEach(() => {
    // Only Date.now is pinned; the approvals store keeps its real 30 s timer.
    vi.spyOn(Date, "now").mockReturnValue(NOW)
  })

  it("renders the host-reported age relative to now", async () => {
    renderPage({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, createdAt: NOW - 5 * 60_000 }],
    })
    await screen.findByTestId("approval-request")
    expect(screen.getByTestId("approval-request-age")).toHaveTextContent(
      "Requested 5 minutes ago",
    )
  })

  it("renders the remaining time when the host reports an expiry", async () => {
    renderPage({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, expiresAt: NOW + 30 * 60_000 }],
    })
    await screen.findByTestId("approval-request")
    expect(screen.getByTestId("approval-request-age")).toHaveTextContent(
      "Expires in 30 minutes",
    )
  })

  it("renders age and expiry together on one plain-text line", async () => {
    renderPage({
      ...WITH_REQUEST,
      requests: [{
        ...WITH_REQUEST.requests[0]!,
        createdAt: NOW - 5 * 60_000,
        expiresAt: NOW + 30 * 60_000,
      }],
    })
    await screen.findByTestId("approval-request")
    expect(screen.getByTestId("approval-request-age")).toHaveTextContent(
      "Requested 5 minutes ago · Expires in 30 minutes",
    )
  })

  it("renders the expired message for a past expiry", async () => {
    renderPage({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, expiresAt: NOW - 60_000 }],
    })
    await screen.findByTestId("approval-request")
    expect(screen.getByTestId("approval-request-age")).toHaveTextContent("Expired")
  })

  it("renders no age line when the host reports no timestamps", async () => {
    renderPage(WITH_REQUEST)
    await screen.findByTestId("approval-request")
    expect(screen.queryByTestId("approval-request-age")).toBeNull()
  })

  it("normalization keeps finite positive request timestamps and drops the rest", () => {
    const raw = {
      ...WITH_REQUEST,
      requests: [
        { ...WITH_REQUEST.requests[0]!, id: "valid", createdAt: 1_700_000_000_000, expiresAt: 1_700_000_060_000 },
        { ...WITH_REQUEST.requests[0]!, id: "zero", createdAt: 0, expiresAt: 0 },
        { ...WITH_REQUEST.requests[0]!, id: "negative", createdAt: -1, expiresAt: -2 },
        { ...WITH_REQUEST.requests[0]!, id: "not-number", createdAt: "1", expiresAt: null },
        { ...WITH_REQUEST.requests[0]!, id: "non-finite", createdAt: Number.NaN, expiresAt: Number.POSITIVE_INFINITY },
        { ...WITH_REQUEST.requests[0]!, id: "partial", expiresAt: 1 },
        { ...WITH_REQUEST.requests[0]!, id: "none" },
      ],
    }
    const base = {
      sessionID: "ses_1",
      tool: "bash",
      action: "Create a draft file notes.md",
      resources: ["notes.md"],
      sessionTitle: "Draft chat",
    }
    expect(normalizePendingApprovals(raw).requests).toStrictEqual([
      { ...base, id: "valid", createdAt: 1_700_000_000_000, expiresAt: 1_700_000_060_000 },
      { ...base, id: "zero" },
      { ...base, id: "negative" },
      { ...base, id: "not-number" },
      { ...base, id: "non-finite" },
      { ...base, id: "partial", expiresAt: 1 },
      { ...base, id: "none" },
    ])
  })
})
