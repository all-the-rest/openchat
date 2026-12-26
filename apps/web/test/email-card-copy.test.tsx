import { render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { RefObject } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { EmailAccountSummary, EmailSettings } from "@openchat/contracts"
import { EMAIL_SENDER_POLICY_DEFAULT } from "@openchat/contracts"
import {
  EMAIL_CARD_COPY_MAX_SEAT,
  EMAIL_CARD_COPY_MIN_SEAT,
  EmailCard,
  emailCardCopySeat,
} from "../src/apps/EmailCard"
import { I18nProvider } from "../src/i18n/provider"

// jsdom has no wasm: record the strict island contract while the host h2 / p /
// role="note" copy and every control stay in the DOM. Rust tests cover visuals,
// AA inks and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
const mocks = vi.hoisted(() => ({
  emailSettings: vi.fn(),
  createEmailAccount: vi.fn(),
  updateEmailAccount: vi.fn(),
  deleteEmailAccount: vi.fn(),
  testEmailAccount: vi.fn(),
  saveEmailPolicy: vi.fn(),
}))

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
vi.mock("../src/api/client", () => ({ api: mocks }))

const EN_TITLE = "Email"
const EN_DESCRIPTION = "Mailboxes the agent may read and send from, and who it may send to."
const EN_SHARED =
  "One email sidecar serves this deployment: the agent's email tools use your mailboxes, and every super-admin can invoke them in chat."
const EN_INACTIVE =
  "Only the deployment owner's mailboxes feed the running email sidecar. These settings are saved for you alone but are not active yet."
const DE_TITLE = "E-Mail"
const DE_DESCRIPTION =
  "Postfächer, aus denen der Agent lesen und senden darf, und an wen er senden darf."
const DE_SHARED =
  "Eine E-Mail-Sidecar bedient dieses Deployment: Die E-Mail-Tools des Agenten laufen über deine Postfächer, und alle Super-Admins können sie im Chat aufrufen."
const DE_INACTIVE =
  "Nur die Postfächer des Deployment-Eigentümers speisen die laufende E-Mail-Sidecar. Diese Einstellungen werden nur für dich gespeichert, sind aber noch nicht aktiv. Bis jede*r Nutzer*in eine eigene Sidecar hat, können alle Super-Admins über den Agenten auf die Postfächer des Eigentümers zugreifen."

const ACCOUNT: EmailAccountSummary = {
  id: "mail_0123456789abcdef",
  label: "Work",
  address: "me@example.com",
  username: "me@example.com",
  imap: { host: "imap.example.com", port: 993, secure: true },
  smtp: { host: "smtp.example.com", port: 465, secure: true },
  authKind: "password",
  draftsFolder: "Drafts",
  sentFolder: "Sent",
  allowDelete: false,
  hasSecret: true,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
}

function settings(overrides: Partial<EmailSettings> = {}): EmailSettings {
  return {
    accounts: [],
    policy: { ...EMAIL_SENDER_POLICY_DEFAULT, recipientLists: {} },
    active: true,
    ...overrides,
  }
}

function renderCard(locale: "en" | "de" = "en", fallbackFocusRef?: RefObject<HTMLHeadingElement | null>) {
  return render(
    <I18nProvider initialLocale={locale}>
      <EmailCard fallbackFocusRef={fallbackFocusRef} />
    </I18nProvider>,
  )
}

function copyIsland() {
  return seen.filter((entry) => entry.island === "openchat-email-card-copy")
}

beforeEach(() => {
  seen.length = 0
  vi.clearAllMocks()
  mocks.emailSettings.mockResolvedValue(settings())
})

describe("email card copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*t + 4 + 20*d + 12 + 16 + 17*s over 18/18/24 conservative columns.
    expect(emailCardCopySeat(EN_TITLE, EN_DESCRIPTION, EN_SHARED)).toBe(234)
    expect(emailCardCopySeat(EN_TITLE, EN_DESCRIPTION, EN_INACTIVE)).toBe(234)
    expect(emailCardCopySeat(DE_TITLE, DE_DESCRIPTION, DE_SHARED)).toBe(271)
    // The full 297-code-point German inactive status needs 373 pt > 360: do not
    // clip it into a canvas, keep the break-words DOM copy visible instead.
    expect(emailCardCopySeat(DE_TITLE, DE_DESCRIPTION, DE_INACTIVE)).toBeNull()
    expect(emailCardCopySeat("x", "y", "z")).toBe(EMAIL_CARD_COPY_MIN_SEAT)
    expect(emailCardCopySeat("x", "y", "z".repeat(24 * 16))).toBe(344)
    expect(emailCardCopySeat("x", "y", "z".repeat(24 * 17))).toBeNull()
    expect(emailCardCopySeat(EN_TITLE, EN_DESCRIPTION, "x".repeat(1_000))).toBeNull()
    expect(EMAIL_CARD_COPY_MAX_SEAT).toBe(360)
  })

  it("passes strict en props and keeps the host section, h2, note and controls", async () => {
    const user = userEvent.setup()
    mocks.emailSettings.mockResolvedValue(settings({ accounts: [ACCOUNT] }))
    renderCard("en")

    const section = await screen.findByTestId("apps-email-card")
    expect(section).toHaveAttribute("aria-labelledby", "apps-email-heading")
    expect(section).toHaveClass("flex", "flex-col", "gap-3", "rounded-box", "border", "p-4")

    const heading = within(section).getByRole("heading", { name: EN_TITLE, level: 2 })
    expect(heading).toHaveAttribute("id", "apps-email-heading")
    expect(heading).toHaveAttribute("tabIndex", "-1")
    expect(heading).toHaveClass("break-words", "text-sm", "font-semibold")
    const description = screen.getByText(EN_DESCRIPTION)
    expect(description.tagName).toBe("P")
    expect(description).toHaveClass("break-words", "text-sm", "text-muted")
    const note = screen.getByRole("note")
    expect(note).toHaveTextContent(EN_SHARED)
    expect(note).toHaveClass("break-words", "rounded-box", "bg-base-200", "p-2", "text-xs", "text-muted")

    // Only the title + description + note block sits inside the seated overlay.
    const overlay = heading.parentElement!.parentElement!
    expect(overlay).toHaveClass("relative", "flex", "flex-col", "gap-3")
    expect((overlay as HTMLElement).style.height).toBe("234px")
    const surfaceWrap = overlay.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-email-card-copy"]'))
      .toHaveClass("h-full", "w-full")
    expect(overlay.contains(screen.getByTestId("apps-email-add"))).toBe(false)
    expect(overlay.contains(screen.getByTestId("apps-email-policy"))).toBe(false)
    expect(overlay.contains(screen.getByTestId(`apps-email-account-${ACCOUNT.id}`))).toBe(false)

    expect(copyIsland()).toEqual([{
      island: "openchat-email-card-copy",
      props: { titleText: EN_TITLE, descriptionText: EN_DESCRIPTION, statusText: EN_SHARED, seat: 234 },
    }])

    // Interactive host controls remain reachable outside the overlay.
    await user.click(screen.getByTestId("apps-email-add"))
    expect(await screen.findByRole("button", { name: "Cancel" })).toBeInTheDocument()
  })

  it("passes German shared props with the exact 271 pt seat", async () => {
    renderCard("de")
    await screen.findByTestId("apps-email-card")

    const heading = screen.getByRole("heading", { name: DE_TITLE, level: 2 })
    const overlay = heading.parentElement!.parentElement!
    expect((overlay as HTMLElement).style.height).toBe("271px")
    expect(screen.getByRole("note")).toHaveTextContent(DE_SHARED)
    expect(copyIsland()).toEqual([{
      island: "openchat-email-card-copy",
      props: { titleText: DE_TITLE, descriptionText: DE_DESCRIPTION, statusText: DE_SHARED, seat: 271 },
    }])
  })

  it("keeps the long German inactive status in visible break-words DOM without mounting the island", async () => {
    mocks.emailSettings.mockResolvedValue(settings({ active: false }))
    renderCard("de")
    await screen.findByTestId("apps-email-card")

    const heading = screen.getByRole("heading", { name: DE_TITLE, level: 2 })
    expect(heading).toHaveAttribute("id", "apps-email-heading")
    expect(heading).toHaveClass("break-words")
    expect(heading.parentElement!.parentElement!).not.toHaveClass("relative")
    expect((heading.parentElement!.parentElement! as HTMLElement).style.height).toBe("")
    const note = screen.getByRole("note")
    expect(note).toHaveTextContent(DE_INACTIVE)
    expect(note).toHaveClass("break-words")
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(copyIsland()).toEqual([])
  })

  it("keeps load/error/gone branching host-owned and mounts no copy island", async () => {
    let resolveSettings!: (value: EmailSettings) => void
    mocks.emailSettings.mockImplementation(
      () => new Promise<EmailSettings>((resolve) => { resolveSettings = resolve }),
    )
    const fallbackFocusRef = { current: null } as RefObject<HTMLHeadingElement | null>
    const view = renderCard("en", fallbackFocusRef)
    expect(screen.queryByTestId("apps-email-card")).toBeNull()
    expect(copyIsland()).toEqual([])
    resolveSettings(settings())
    await screen.findByTestId("apps-email-card")
    expect(copyIsland()).toHaveLength(1)

    view.unmount()
    seen.length = 0
    mocks.emailSettings.mockRejectedValue(Object.assign(new Error("gone"), { status: 404 }))
    const fallback = document.createElement("h1")
    fallback.tabIndex = -1
    document.body.appendChild(fallback)
    fallbackFocusRef.current = fallback
    renderCard("en", fallbackFocusRef)
    await waitFor(() => expect(mocks.emailSettings).toHaveBeenCalledTimes(2))
    expect(screen.queryByTestId("apps-email-card")).toBeNull()
    expect(copyIsland()).toEqual([])
    await waitFor(() => expect(document.activeElement).toBe(fallback))
    fallback.remove()

    seen.length = 0
    mocks.emailSettings.mockRejectedValue(new Error("offline"))
    renderCard("en")
    expect(await screen.findByText("Email")).toHaveClass("text-sm", "font-semibold")
    expect(screen.getByRole("alert")).toHaveTextContent("Email settings could not be loaded.")
    expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument()
    expect(screen.queryByTestId("apps-email-card")).toBeNull()
    expect(copyIsland()).toEqual([])
  })
})
