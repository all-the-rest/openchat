import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { InviteCreateResponse } from "@openchat/contracts"
import { describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import {
  AccountsSettings,
  type AccountsApi,
  type AccountsSettingsProps,
} from "../src/settings/AccountsSettings"

const SUPER = { email: "root@example.com", role: "super-admin" as const }
const PLAIN = { email: "user@example.com", role: "user" as const }
const TOKEN = "abcDEF0123456789_-abcDEF0123456789_-abcDEF012"

function fakeClient(response: InviteCreateResponse = {
  token: TOKEN,
  expiresAt: "2026-12-20T00:00:00.000Z",
}): AccountsApi {
  return {
    accounts: vi.fn(async () => ({ accounts: [] })),
    setAccountRole: vi.fn(async () => ({})),
    setAccountDisabled: vi.fn(async () => ({})),
    createInvite: vi.fn(async () => response),
  }
}

function renderPage(props: AccountsSettingsProps, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider locale={locale}>
      <AccountsSettings {...props} />
    </I18nProvider>,
  )
}

describe("invite creation in account settings", () => {
  it("offers invite creation to admins but not to regular users", () => {
    const client = fakeClient()
    const { unmount } = renderPage({ client, viewer: SUPER })
    expect(screen.getByTestId("accounts-invite")).toBeInTheDocument()
    expect(screen.getByTestId("invite-create")).toBeInTheDocument()
    expect(client.createInvite).not.toHaveBeenCalled()
    unmount()

    renderPage({ client: fakeClient(), viewer: PLAIN })
    expect(screen.queryByTestId("accounts-invite")).not.toBeInTheDocument()
  })

  it("reveals the link once, copies it and keeps the token out of storage", async () => {
    const user = userEvent.setup()
    // userEvent installs its own clipboard stub on setup, so spy afterwards.
    const writeText = vi.spyOn(navigator.clipboard, "writeText")
    const client = fakeClient()
    renderPage({ client, viewer: SUPER })

    await user.click(screen.getByTestId("invite-create"))
    const field = await screen.findByTestId("invite-url") as HTMLInputElement
    const expected = `${window.location.origin}/accept-invite#token=${encodeURIComponent(TOKEN)}`
    expect(field.value).toBe(expected)
    // The new field receives focus; the live region is mounted before its text.
    expect(field).toHaveFocus()
    expect(screen.getByTestId("invite-live")).toHaveTextContent("shown only once")
    expect(screen.getByTestId("invite-reveal")).toHaveTextContent("shown only once")
    expect(client.createInvite).toHaveBeenCalledTimes(1)

    await user.click(screen.getByTestId("invite-copy"))
    expect(writeText).toHaveBeenCalledWith(expected)
    expect(screen.getByTestId("invite-copy")).toHaveTextContent("Copied")
    expect(screen.getByTestId("invite-live")).toHaveTextContent("Copied")
    expect(JSON.stringify(window.localStorage)).not.toContain(TOKEN)
    expect(JSON.stringify(window.sessionStorage)).not.toContain(TOKEN)
  })

  it("reports a failed invite without revealing a link", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    client.createInvite = vi.fn(async () => {
      throw new Error("upstream detail")
    })
    renderPage({ client, viewer: SUPER })

    await user.click(screen.getByTestId("invite-create"))
    expect(await screen.findByTestId("invite-error")).toHaveTextContent(
      "The invitation could not be created.",
    )
    expect(screen.queryByTestId("invite-url")).not.toBeInTheDocument()
    expect(screen.getByTestId("invite-error")).not.toHaveTextContent("upstream")
  })

  it("uses German strings in the invite section", () => {
    renderPage({ client: fakeClient(), viewer: SUPER }, "de")
    expect(screen.getByTestId("accounts-invite")).toHaveTextContent("Benutzer einladen")
    expect(screen.getByTestId("invite-create")).toHaveTextContent("Einladung erstellen")
  })
})
