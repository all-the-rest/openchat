import type { PendingApprovalsResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import { MemoryRouter } from "react-router-dom"
import { describe, expect, it, vi } from "vitest"
import { ApprovalsPage } from "../src/approvals/ApprovalsPage"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  pendingApprovals: vi.fn(),
  replyPermission: vi.fn(),
  markHandoffHandled: vi.fn(),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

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

function wrap() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter>
          <ApprovalsPage />
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

describe("approvals standing rule", () => {
  it("shows the exact rule before the always click", async () => {
    mocks.pendingApprovals.mockResolvedValue(WITH_REQUEST)
    wrap()
    expect(await screen.findByTestId("approval-standing-rule")).toHaveTextContent(
      "Always allow: bash on notes.md",
    )
  })

  it.each([
    ["derivable", { resources: ["notes.md"] }],
    ["caveat", { tool: "code", resources: [] }],
  ])("attaches standing-rule text only to always (%s)", async (_name, overrides) => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, ...overrides }],
    })
    wrap()
    const rule = await screen.findByTestId("approval-standing-rule")
    const once = screen.getByTestId("approval-allow-once")
    const always = screen.getByTestId("approval-allow-always")
    expect(rule.parentElement).toBe(always.parentElement)
    expect(once.parentElement).not.toContainElement(rule)
    expect(once).not.toHaveAttribute("aria-describedby")
    expect(always).toHaveAttribute("aria-describedby", rule.id)
  })

  it("shows no rule line and no description when the request has no resource", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, resources: [] }],
    })
    wrap()
    await screen.findByTestId("approval-request")
    expect(screen.queryByTestId("approval-standing-rule")).toBeNull()
    expect(screen.getByTestId("approval-allow-always")).not.toHaveAttribute(
      "aria-describedby",
    )
  })

  it("shows the code standing-rule caveat before the always click", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, tool: "code", resources: [] }],
    })
    wrap()
    expect(await screen.findByTestId("approval-standing-rule")).toHaveTextContent(
      "no standing rule is created for code tools",
    )
  })

  it("shows the resource caveat when a present resource cannot ground a rule", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, resources: ["x".repeat(300)] }],
    })
    wrap()
    expect(await screen.findByTestId("approval-standing-rule")).toHaveTextContent(
      "resource this rule would be derived from is empty or too long",
    )
  })

  it("ignores a later empty resource: derivation grounds on the first resource only", async () => {
    mocks.pendingApprovals.mockResolvedValue({
      ...WITH_REQUEST,
      requests: [{ ...WITH_REQUEST.requests[0]!, resources: ["valid.md", ""] }],
    })
    wrap()
    const rule = await screen.findByTestId("approval-standing-rule")
    expect(rule).toHaveTextContent("Always allow: bash on valid.md")
    expect(rule).not.toHaveTextContent("empty or too long")
  })
})
