import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { AccountSummary } from "@openchat/contracts"
import { describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import {
  AccountsSettings,
  type AccountsApi,
  type AccountsSettingsProps,
} from "../src/settings/AccountsSettings"
import { visibleSections } from "../src/settings/SettingsLayout"

const ROWS: AccountSummary[] = [
  { id: "a1", email: "root@example.com", role: "super-admin", disabledAt: null, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "a2", email: "admin@example.com", role: "admin", disabledAt: null, createdAt: "2026-01-02T00:00:00.000Z" },
  { id: "a3", email: "user@example.com", role: "user", disabledAt: null, createdAt: "2026-01-03T00:00:00.000Z" },
  { id: "a4", email: "gone@example.com", role: "user", disabledAt: "2026-02-01T00:00:00.000Z", createdAt: "2026-01-04T00:00:00.000Z" },
]

function fakeClient(rows: AccountSummary[] = ROWS): AccountsApi {
  return {
    accounts: vi.fn(async () => ({ accounts: rows })),
    setAccountRole: vi.fn(async () => ({})),
    setAccountDisabled: vi.fn(async () => ({})),
    createInvite: vi.fn(async () => ({ token: "token", expiresAt: "2026-12-20T00:00:00.000Z" })),
  }
}

function renderPage(props: AccountsSettingsProps = {}) {
  return render(
    <I18nProvider locale="en">
      <AccountsSettings {...props} />
    </I18nProvider>,
  )
}

const SUPER = { email: "root@example.com", role: "super-admin" as const }
const ADMIN = { email: "admin@example.com", role: "admin" as const }
const PLAIN = { email: "user@example.com", role: "user" as const }

describe("account administration UI (#94)", () => {
  it("offers the accounts section only to management roles", () => {
    expect(visibleSections(null).map((s) => s.to)).not.toContain("/settings/accounts")
    expect(visibleSections("user").map((s) => s.to)).not.toContain("/settings/accounts")
    expect(visibleSections("admin").map((s) => s.to)).toContain("/settings/accounts")
    expect(visibleSections("super-admin").map((s) => s.to)).toContain("/settings/accounts")
  })

  it("shows a forbidden note without loading for a plain account", () => {
    const client = fakeClient()
    renderPage({ client, viewer: PLAIN })

    expect(screen.getByTestId("accounts-forbidden")).toBeInTheDocument()
    expect(client.accounts).not.toHaveBeenCalled()
  })

  it("lists accounts with role and status for a super-admin", async () => {
    renderPage({ client: fakeClient(), viewer: SUPER })

    const list = await screen.findByTestId("accounts-list")
    expect(within(list).getAllByRole("listitem")).toHaveLength(4)
    expect(screen.getByTestId("account-status-gone@example.com")).toHaveTextContent("Disabled")
    expect(screen.getByTestId("account-status-user@example.com")).toHaveTextContent("Active")
    // Self is marked and offers no controls; others get a role select.
    expect(within(screen.getByTestId("account-row-root@example.com")).getByText("You")).toBeInTheDocument()
    expect(screen.queryByTestId("account-toggle-root@example.com")).not.toBeInTheDocument()
    expect(screen.getByTestId("account-role-user@example.com").tagName).toBe("SELECT")
  })

  it("changes a role and reloads the list", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    renderPage({ client, viewer: SUPER })
    await screen.findByTestId("accounts-list")

    await user.selectOptions(screen.getByTestId("account-role-user@example.com"), "admin")

    expect(client.setAccountRole).toHaveBeenCalledWith("a3", "admin")
    expect(client.accounts).toHaveBeenCalledTimes(2)
  })

  it("asks before disabling and cancels without a request", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    renderPage({ client, viewer: SUPER })
    await screen.findByTestId("accounts-list")

    await user.click(screen.getByTestId("account-toggle-user@example.com"))
    expect(screen.getByTestId("account-confirm-user@example.com")).toBeInTheDocument()
    await user.click(screen.getByText("Cancel"))
    expect(client.setAccountDisabled).not.toHaveBeenCalled()

    await user.click(screen.getByTestId("account-toggle-user@example.com"))
    await user.click(screen.getByTestId("account-confirm-disable-user@example.com"))
    expect(client.setAccountDisabled).toHaveBeenCalledWith("a3", true)
  })

  it("re-enables a disabled account without a confirmation", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    renderPage({ client, viewer: SUPER })
    await screen.findByTestId("accounts-list")

    await user.click(screen.getByTestId("account-toggle-gone@example.com"))
    expect(client.setAccountDisabled).toHaveBeenCalledWith("a4", false)
  })

  it("lets an admin act on regular users only and never assign roles", async () => {
    renderPage({ client: fakeClient(), viewer: ADMIN })
    await screen.findByTestId("accounts-list")

    expect(screen.queryByRole("combobox")).not.toBeInTheDocument()
    expect(screen.getByTestId("account-toggle-user@example.com")).toBeInTheDocument()
    expect(screen.queryByTestId("account-toggle-admin@example.com")).not.toBeInTheDocument()
    expect(screen.queryByTestId("account-toggle-root@example.com")).not.toBeInTheDocument()
  })

  it("reports a failed change with an alert", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    client.setAccountDisabled = vi.fn(async () => {
      throw new Error("forbidden")
    })
    renderPage({ client, viewer: SUPER })
    await screen.findByTestId("accounts-list")

    await user.click(screen.getByTestId("account-toggle-user@example.com"))
    await user.click(screen.getByTestId("account-confirm-disable-user@example.com"))

    expect(await screen.findByTestId("accounts-action-error")).toHaveTextContent("The change failed.")
  })

  it("retries after a failed load", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    client.accounts = vi
      .fn<AccountsApi["accounts"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ accounts: ROWS })
    renderPage({ client, viewer: SUPER })

    await screen.findByTestId("accounts-load-error")
    await user.click(screen.getByText("Retry"))
    expect(await screen.findByTestId("accounts-list")).toBeInTheDocument()
  })
})
