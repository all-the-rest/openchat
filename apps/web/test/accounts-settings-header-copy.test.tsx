import type { AccountSummary } from "@openchat/contracts"
import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"
import {
  ACCOUNTS_SETTINGS_HEADER_COPY_MAX_SEAT,
  ACCOUNTS_SETTINGS_HEADER_COPY_MIN_SEAT,
  AccountsSettings,
  accountsSettingsHeaderCopySeat,
  type AccountsApi,
  type AccountsSettingsProps,
} from "../src/settings/AccountsSettings"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    if (!harness.seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

// Real en/de strings from `i18n/messages/accounts.ts` and `locales/de/messages.po`.
const EN = {
  heading: "Accounts",
  description: "Who can sign in to this deployment and what they may do.",
  seat: 84,
}
const DE = {
  heading: "Konten",
  description: "Wer sich bei dieser Installation anmelden darf und was er tun kann.",
  seat: 104,
}

const ROWS: AccountSummary[] = [
  { id: "a1", email: "root@example.com", role: "super-admin", disabledAt: null, createdAt: "2026-01-01T00:00:00.000Z" },
  { id: "a2", email: "user@example.com", role: "user", disabledAt: null, createdAt: "2026-01-03T00:00:00.000Z" },
  { id: "a3", email: "gone@example.com", role: "user", disabledAt: "2026-02-01T00:00:00.000Z", createdAt: "2026-01-04T00:00:00.000Z" },
]
const SUPER = { email: "root@example.com", role: "super-admin" as const }
const PLAIN = { email: "user@example.com", role: "user" as const }
const TOKEN = "abcDEF0123456789_-abcDEF0123456789_-abcDEF012"
const INVITE_URL = `${window.location.origin}/accept-invite#token=${encodeURIComponent(TOKEN)}`

function fakeClient(rows: AccountSummary[] = ROWS): AccountsApi {
  return {
    accounts: vi.fn(async () => ({ accounts: rows })),
    setAccountRole: vi.fn(async () => ({})),
    setAccountDisabled: vi.fn(async () => ({})),
    createInvite: vi.fn(async () => ({
      token: TOKEN,
      expiresAt: "2026-12-20T00:00:00.000Z",
    })),
  }
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderSettings(
  props: AccountsSettingsProps = {},
  locale: "en" | "de" = "en",
  withSwitch = false,
) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <AccountsSettings {...props} />
    </I18nProvider>,
  )
}

function copyIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-accounts-settings-header-copy")
}

function inviteIsland() {
  return harness.seen.filter((entry) => entry.island === "openchat-accounts-invite-copy")
}

function headerOverlay() {
  return screen.getByRole("heading", { name: EN.heading, level: 2 })
    .parentElement!.querySelector('[aria-hidden="true"]')!
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("accounts settings header copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*h + 4 + 20*d at 20 heading / 20 description conservative columns.
    expect([...EN.heading].length).toBe(8)
    expect([...EN.description].length).toBe(56)
    expect([...DE.heading].length).toBe(6)
    expect([...DE.description].length).toBe(67)
    expect(accountsSettingsHeaderCopySeat(EN.heading, EN.description)).toBe(EN.seat)
    expect(accountsSettingsHeaderCopySeat(DE.heading, DE.description)).toBe(DE.seat)
    // Formula minimum = 20 + 4 + 20 = 44 pt, equal to the defensive floor.
    expect(ACCOUNTS_SETTINGS_HEADER_COPY_MIN_SEAT).toBe(44)
    expect(accountsSettingsHeaderCopySeat("x", "y")).toBe(44)
    expect(accountsSettingsHeaderCopySeat("", "")).toBe(44)
    expect(accountsSettingsHeaderCopySeat("x".repeat(20), "y".repeat(20))).toBe(44)
    expect(accountsSettingsHeaderCopySeat("x".repeat(21), "y")).toBe(64)
    expect(accountsSettingsHeaderCopySeat("x", "y".repeat(21))).toBe(64)
    expect(accountsSettingsHeaderCopySeat("x", "x".repeat(20 * 10))).toBe(224)
    expect(accountsSettingsHeaderCopySeat("x", "x".repeat(20 * 11))).toBeNull()
    expect(accountsSettingsHeaderCopySeat("x".repeat(20 * 10), "y")).toBe(224)
    expect(accountsSettingsHeaderCopySeat("x".repeat(20 * 11), "y")).toBeNull()
    expect(ACCOUNTS_SETTINGS_HEADER_COPY_MAX_SEAT).toBe(240)
  })

  it("passes strict en props and keeps the section frame, invite card and account rows host-owned", async () => {
    const user = userEvent.setup()
    const client = fakeClient()
    renderSettings({ client, viewer: SUPER }, "en")

    const frame = screen.getByTestId("accounts-settings")
    expect(frame).toHaveAttribute("aria-label", EN.heading)
    const heading = within(frame).getByRole("heading", { name: EN.heading, level: 2 })
    expect(heading).toHaveClass("text-sm", "font-semibold", "text-secondary", "outline-none", "break-words")
    expect(heading).toHaveAttribute("tabindex", "-1")
    expect(screen.getByText(EN.description)).toHaveClass("mt-1", "text-sm", "text-secondary", "break-words")

    // Only h2 + p sit inside the relative seated overlay.
    const copyBox = heading.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--accounts-settings-header-copy-seat)]")
    expect(copyBox.style.getPropertyValue("--accounts-settings-header-copy-seat")).toBe(`${EN.seat}px`)
    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--accounts-settings-header-copy-seat)]")
    expect(overlay?.querySelector('[data-rune-island="openchat-accounts-settings-header-copy"]'))
      .toHaveClass("h-[var(--accounts-settings-header-copy-seat)]", "w-full")

    const inviteCard = screen.getByTestId("accounts-invite")
    const inviteLive = screen.getByTestId("invite-live")
    const inviteCreate = screen.getByTestId("invite-create")
    const list = await screen.findByTestId("accounts-list")
    for (const hostEl of [frame, inviteCard, inviteLive, inviteCreate, list]) {
      expect(copyBox.contains(hostEl)).toBe(false)
      expect(overlay!.contains(hostEl)).toBe(false)
    }

    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-accounts-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
    // Security boundary: no emails, roles or invite URLs cross into header props.
    const propsJson = JSON.stringify(copyIsland())
    expect(propsJson).not.toContain("root@example.com")
    expect(propsJson).not.toContain("super-admin")
    expect(propsJson).not.toContain("accept-invite")
    expect(propsJson).not.toContain(TOKEN)

    // Programmatic focus target + interactive host controls remain reachable.
    heading.focus()
    expect(heading).toHaveFocus()
    await user.selectOptions(screen.getByTestId("account-role-user@example.com"), "admin")
    expect(client.setAccountRole).toHaveBeenCalledWith("a2", "admin")
    await user.click(screen.getByTestId("account-toggle-gone@example.com"))
    expect(client.setAccountDisabled).toHaveBeenCalledWith("a3", false)
    await user.click(screen.getByTestId("account-toggle-user@example.com"))
    await user.click(screen.getByTestId("account-confirm-disable-user@example.com"))
    expect(client.setAccountDisabled).toHaveBeenCalledWith("a2", true)
    expect(document.querySelector('[data-rune-island="openchat-accounts-settings-header-copy"]'))
      .toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 104 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderSettings({ client: fakeClient(), viewer: SUPER }, "en", true)
    expect(copyIsland().at(-1)?.props).toEqual({
      headingText: EN.heading, descriptionText: EN.description, seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--accounts-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(screen.getByText(DE.description)).toBeVisible()
    expect(copyIsland().at(-1)).toEqual({
      instance: 1,
      island: "openchat-accounts-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    })
  })

  it("never covers or intercepts the sibling AccountsInviteCard secret flow", async () => {
    const user = userEvent.setup()
    const writeText = vi.spyOn(navigator.clipboard, "writeText")
    renderSettings({ client: fakeClient(), viewer: SUPER }, "de")

    expect(await screen.findByTestId("accounts-list")).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: DE.heading, level: 2 }).parentElement!.style
      .getPropertyValue("--accounts-settings-header-copy-seat")).toBe(`${DE.seat}px`)
    expect(inviteIsland().at(-1)).toEqual({
      instance: 2,
      island: "openchat-accounts-invite-copy",
      props: expect.objectContaining({ seat: 92 }),
    })

    await user.click(screen.getByTestId("invite-create"))
    const field = await screen.findByTestId("invite-url") as HTMLInputElement
    expect(field.value).toBe(INVITE_URL)
    expect(field).toHaveFocus()
    await user.click(screen.getByTestId("invite-copy"))
    expect(writeText).toHaveBeenCalledWith(INVITE_URL)
    expect(screen.getByTestId("invite-live")).toHaveTextContent("Kopiert")

    const overlay = screen.getByRole("heading", { name: DE.heading, level: 2 })
      .parentElement!.querySelector('[aria-hidden="true"]')!
    expect(overlay.contains(field)).toBe(false)
    expect(overlay.contains(screen.getByTestId("invite-copy"))).toBe(false)
    expect(overlay.contains(screen.getByTestId("invite-create"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-accounts-settings-header-copy",
      props: { headingText: DE.heading, descriptionText: DE.description, seat: DE.seat },
    }])
    expect(JSON.stringify(copyIsland())).not.toContain(TOKEN)
    expect(JSON.stringify(window.localStorage)).not.toContain(TOKEN)
    expect(JSON.stringify(window.sessionStorage)).not.toContain(TOKEN)
  })

  it("keeps forbidden, loading, loadFailed and retry branches host-owned", async () => {
    const user = userEvent.setup()
    const plain = renderSettings({ client: fakeClient(), viewer: PLAIN }, "en")
    expect(screen.getByTestId("accounts-forbidden")).toBeInTheDocument()
    expect(screen.queryByTestId("accounts-invite")).toBeNull()
    expect(headerOverlay().contains(screen.getByTestId("accounts-forbidden"))).toBe(false)
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-accounts-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
    plain.unmount()
    harness.seen.length = 0
    harness.nextInstance = 0

    const client = fakeClient()
    client.accounts = vi.fn<AccountsApi["accounts"]>()
      .mockRejectedValueOnce(new Error("offline"))
      .mockResolvedValueOnce({ accounts: ROWS })
    renderSettings({ client, viewer: SUPER }, "en")
    expect(await screen.findByTestId("accounts-load-error")).toHaveTextContent("Accounts could not be loaded.")
    expect(headerOverlay().contains(screen.getByTestId("accounts-load-error"))).toBe(false)
    await user.click(screen.getByText("Retry"))
    expect(await screen.findByTestId("accounts-list")).toBeInTheDocument()
    expect(headerOverlay().contains(screen.getByTestId("accounts-list"))).toBe(false)
    await waitFor(() => expect(client.accounts).toHaveBeenCalledTimes(2))
    expect(copyIsland()).toEqual([{
      instance: 1,
      island: "openchat-accounts-settings-header-copy",
      props: { headingText: EN.heading, descriptionText: EN.description, seat: EN.seat },
    }])
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", async () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 11)
    i18n.load({ en: { "accounts.description": oversized } })
    try {
      expect(accountsSettingsHeaderCopySeat(EN.heading, oversized)).toBeNull()
      renderSettings({ client: fakeClient(), viewer: SUPER }, "en")
      expect(screen.getByRole("heading", { name: EN.heading, level: 2 })).toBeVisible()
      expect(screen.getByText(oversized)).toHaveClass("break-words")
      expect(await screen.findByTestId("accounts-list")).toBeInTheDocument()
      expect(document.querySelector('[data-rune-island="openchat-accounts-settings-header-copy"]'))
        .toBeNull()
      expect(copyIsland()).toEqual([])
      // The sibling invite island is independent of the header cap.
      expect(inviteIsland()).toEqual([{
        instance: 1,
        island: "openchat-accounts-invite-copy",
        props: expect.objectContaining({ seat: 75 }),
      }])
    } finally {
      i18n.load({ en: { "accounts.description": EN.description } })
    }
  })
})
