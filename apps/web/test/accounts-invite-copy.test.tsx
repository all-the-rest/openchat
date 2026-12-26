import { fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { createRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import {
  AccountsInviteCard,
  accountsInviteCopySeat,
} from "../src/settings/AccountsInviteCard"
import {
  AccountsSettings,
  type AccountsApi,
  type AccountsSettingsProps,
} from "../src/settings/AccountsSettings"

// jsdom has no wasm: record the island contract while the React h3/p, live
// region, button and revealed link keep the accessible/visible presentation.
// Rust headless tests cover the actual Rune visuals and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
      />
    )
  },
}))

// Real en/de strings from `i18n/messages/invites.ts` and `locales/de/messages.po`.
const EN_TITLE = "Invite a user"
const EN_DESC = "Create a one-time link that lets someone join this deployment as a user."
const DE_TITLE = "Benutzer einladen"
const DE_DESC =
  "Erstelle einen einmaligen Link, mit dem jemand als Benutzer dieser Installation beitreten kann."
const TOKEN = "abcDEF0123456789_-abcDEF0123456789_-abcDEF012"
const INVITE_URL = `${window.location.origin}/accept-invite#token=${encodeURIComponent(TOKEN)}`

const SUPER = { email: "root@example.com", role: "super-admin" as const }

function fakeClient(): AccountsApi {
  return {
    accounts: vi.fn(async () => ({ accounts: [] })),
    setAccountRole: vi.fn(async () => ({})),
    setAccountDisabled: vi.fn(async () => ({})),
    createInvite: vi.fn(async () => ({
      token: TOKEN,
      expiresAt: "2026-12-20T00:00:00.000Z",
    })),
  }
}

function renderSettings(props: AccountsSettingsProps, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider locale={locale}>
      <AccountsSettings {...props} />
    </I18nProvider>,
  )
}

// `AccountsSettings` also mounts the header-copy island; keep these assertions
// scoped to the invite island itself.
const inviteSeen = () =>
  seen.filter((entry) => entry.island === "openchat-accounts-invite-copy")

beforeEach(() => {
  seen.length = 0
})

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("accounts invite copy island (#165, #261)", () => {
  it("computes exact host seats for the real en/de strings, floor and cap", () => {
    // 20 pt/title line over 18 cols + 4 pt mt-1 + 17 pt/desc line over 24 cols.
    expect(accountsInviteCopySeat(EN_TITLE, EN_DESC)).toBe(75)
    expect(accountsInviteCopySeat(DE_TITLE, DE_DESC)).toBe(92)
    expect(accountsInviteCopySeat("x", "y")).toBe(41)
    expect(accountsInviteCopySeat("", "")).toBe(41)
    expect(accountsInviteCopySeat("x".repeat(18), "y".repeat(24))).toBe(41)
    expect(accountsInviteCopySeat("x".repeat(19), "y".repeat(24))).toBe(61)
    expect(accountsInviteCopySeat("x".repeat(18), "y".repeat(25))).toBe(58)
    expect(accountsInviteCopySeat("x", "y".repeat(192))).toBe(160)
    expect(accountsInviteCopySeat("x", "y".repeat(193))).toBeNull()
    expect(accountsInviteCopySeat("x".repeat(4_000), "y".repeat(4_000))).toBeNull()
  })

  it("passes strict title/description/seat props and keeps every control host-owned", () => {
    const create = vi.fn()
    const copy = vi.fn()
    render(
      <I18nProvider locale="en">
        <AccountsInviteCard
          inviteUrl={INVITE_URL}
          inviteCopied={false}
          inviteBusy={false}
          inviteError={null}
          inviteUrlRef={createRef<HTMLInputElement>()}
          create={create}
          copy={copy}
        />
      </I18nProvider>,
    )

    const card = screen.getByTestId("accounts-invite")
    expect(card).toHaveClass("mt-4", "rounded-card", "border", "border-subtle", "bg-surface", "p-4")
    const live = screen.getByTestId("invite-live")
    expect(live).toHaveAttribute("role", "status")
    expect(live).toHaveAttribute("aria-live", "polite")
    expect(live).toHaveClass("sr-only")
    expect(live).toHaveTextContent("shown only once")

    const heading = screen.getByRole("heading", { level: 3, name: EN_TITLE })
    expect(heading).toHaveClass("text-sm", "font-semibold")
    const description = screen.getByText(EN_DESC)
    expect(description.tagName).toBe("P")
    expect(description).toHaveClass("mt-1", "text-xs", "text-muted")

    // Only h3 + p sit inside the relative seated overlay; the live region,
    // create button and reveal block stay outside and reachable.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--accounts-invite-copy-seat)]")
    expect(copyBox.getAttribute("style")).toContain("--accounts-invite-copy-seat: 75px")
    expect(copyBox.contains(live)).toBe(false)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none",
      "absolute",
      "inset-x-0",
      "top-0",
      "h-[var(--accounts-invite-copy-seat)]",
    )
    expect(overlay?.querySelector('[data-rune-island="openchat-accounts-invite-copy"]'))
      .toHaveClass("h-[var(--accounts-invite-copy-seat)]", "w-full")

    const createButton = screen.getByTestId("invite-create")
    expect(copyBox.contains(createButton)).toBe(false)
    expect(createButton).toHaveClass("btn", "btn-sm", "mt-3", "min-h-11")
    expect(createButton).not.toBeDisabled()
    const reveal = screen.getByTestId("invite-reveal")
    expect(copyBox.contains(reveal)).toBe(false)
    expect(within(reveal).getByText(/shown only once/)).toBeInTheDocument()
    expect(reveal.querySelector(".alert-warning")).not.toBeNull()
    const field = screen.getByTestId("invite-url") as HTMLInputElement
    expect(field).toHaveAttribute("readonly")
    expect(field.value).toBe(INVITE_URL)
    const copyButton = screen.getByTestId("invite-copy")
    fireEvent.click(copyButton)
    expect(copy).toHaveBeenCalledTimes(1)

    expect(seen).toEqual([{
      island: "openchat-accounts-invite-copy",
      props: { titleText: EN_TITLE, descriptionText: EN_DESC, seat: 75 },
    }])
    // Security boundary: no invite URL, token, clipboard value or error crosses.
    const propsJson = JSON.stringify(seen)
    expect(propsJson).not.toContain(TOKEN)
    expect(propsJson).not.toContain("inviteUrl")
    expect(propsJson).not.toContain("inviteCopied")
    expect(propsJson).not.toContain("inviteError")
    fireEvent.click(createButton)
    expect(create).toHaveBeenCalledTimes(1)
  })

  it("keeps busy, copied and error states on the host outside the island", () => {
    render(
      <I18nProvider locale="de">
        <AccountsInviteCard
          inviteUrl={INVITE_URL}
          inviteCopied
          inviteBusy
          inviteError="copyFailed"
          inviteUrlRef={createRef<HTMLInputElement>()}
          create={vi.fn()}
          copy={vi.fn()}
        />
      </I18nProvider>,
    )
    const heading = screen.getByRole("heading", { level: 3, name: DE_TITLE })
    expect(screen.getByText(DE_DESC)).toHaveClass("mt-1", "text-xs", "text-muted")
    expect(heading.parentElement!.getAttribute("style"))
      .toContain("--accounts-invite-copy-seat: 92px")
    const copyBox = heading.parentElement!
    const createButton = screen.getByTestId("invite-create")
    expect(createButton).toBeDisabled()
    expect(createButton).toHaveAttribute("aria-busy", "true")
    expect(copyBox.contains(createButton)).toBe(false)
    const error = screen.getByTestId("invite-error")
    expect(error).toHaveAttribute("role", "alert")
    expect(copyBox.contains(error)).toBe(false)
    expect(screen.getByTestId("invite-live")).toHaveTextContent("Kopiert")
    expect(seen).toEqual([{
      island: "openchat-accounts-invite-copy",
      props: { titleText: DE_TITLE, descriptionText: DE_DESC, seat: 92 },
    }])
    expect(JSON.stringify(seen)).not.toContain(TOKEN)
    expect(JSON.stringify(seen)).not.toContain("copyFailed")
  })

  it("never passes the revealed invite URL into island props during the real create/copy flow", async () => {
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, "writeText")
    const client = fakeClient()
    renderSettings({ client, viewer: SUPER })

    const expectedProps = {
      island: "openchat-accounts-invite-copy",
      props: { titleText: EN_TITLE, descriptionText: EN_DESC, seat: 75 },
    }
    expect(inviteSeen()).toEqual([expectedProps])

    await user.click(screen.getByTestId("invite-create"))
    const field = await screen.findByTestId("invite-url") as HTMLInputElement
    expect(field.value).toBe(INVITE_URL)
    expect(field).toHaveFocus()
    await user.click(screen.getByTestId("invite-copy"))
    expect(writeText).toHaveBeenCalledWith(INVITE_URL)
    expect(screen.getByTestId("invite-live")).toHaveTextContent("Copied")
    expect(inviteSeen()).toEqual([expectedProps])
    // The security boundary holds across every state transition.
    expect(JSON.stringify(seen)).not.toContain(TOKEN)
    expect(JSON.stringify(seen)).not.toContain("accept-invite")
    expect(JSON.stringify(seen)).not.toContain("Copied")
  })

  it("keeps the card's create button clickable and the secret out of storage", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    renderSettings({ client, viewer: SUPER }, "de")
    expect(screen.getByRole("heading", { level: 3, name: DE_TITLE })).toBeInTheDocument()
    expect(screen.getByTestId("invite-create")).toHaveTextContent("Einladung erstellen")
    await user.click(screen.getByTestId("invite-create"))
    expect(await screen.findByTestId("invite-url")).toHaveValue(INVITE_URL)
    expect(JSON.stringify(window.localStorage)).not.toContain(TOKEN)
    expect(JSON.stringify(window.sessionStorage)).not.toContain(TOKEN)
    expect(inviteSeen()).toEqual([{
      island: "openchat-accounts-invite-copy",
      props: { titleText: DE_TITLE, descriptionText: DE_DESC, seat: 92 },
    }])
    expect(JSON.stringify(seen)).not.toContain(TOKEN)
  })
})
