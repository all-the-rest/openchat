import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type {
  EmailAccountSummary,
  EmailSenderPolicy,
  EmailSettings,
} from "@openchat/contracts"
import { EMAIL_SENDER_POLICY_DEFAULT } from "@openchat/contracts"
import { EmailCard } from "../src/apps/EmailCard"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const fetchMock = vi.fn()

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

interface Harness {
  state: EmailSettings | null
  requests: Array<{ method: string; url: string; body: unknown }>
  testResult: { ok: boolean; code: string }
}

let harness: Harness

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

beforeEach(() => {
  harness = {
    state: settings(),
    requests: [],
    testResult: { ok: false, code: "smtp_auth" },
  }
  fetchMock.mockReset()
  fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    const method = init?.method ?? "GET"
    const body = init?.body === undefined ? undefined : (JSON.parse(String(init.body)) as unknown)
    harness.requests.push({ method, url, body })
    if (url === "/api/email" && method === "GET") {
      return harness.state === null ? json({ error: { code: "not_found" } }, 404) : json(harness.state)
    }
    if (url === "/api/email/accounts" && method === "POST") {
      harness.state = { ...(harness.state ?? settings()), accounts: [ACCOUNT] }
      return json(ACCOUNT, 201)
    }
    const account = /^\/api\/email\/accounts\/([^/]+)$/.exec(url)
    if (account && method === "PATCH") {
      const next = { ...ACCOUNT, label: "Personal" }
      harness.state = settings({ ...harness.state, accounts: [next] })
      return json(next)
    }
    if (account && method === "DELETE") {
      harness.state = settings({ ...harness.state, accounts: [] })
      return json({ ok: true })
    }
    const probe = /^\/api\/email\/accounts\/([^/]+)\/test$/.exec(url)
    if (probe && method === "POST") return json(harness.testResult)
    if (url === "/api/email/policy" && method === "PUT") {
      const policy = body as EmailSenderPolicy
      harness.state = settings({ ...harness.state, policy })
      return json(policy)
    }
    throw new Error(`unexpected request: ${method} ${url}`)
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderCard() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <EmailCard />
      </I18nProvider>
    </ThemeProvider>,
  )
}

function card(): HTMLElement {
  return screen.getByTestId("apps-email-card")
}

describe("Email card (#161)", () => {
  it("hides the whole card when the deployment has no email surface", async () => {
    harness.state = null
    renderCard()
    await waitFor(() => expect(harness.requests).toHaveLength(1))
    expect(screen.queryByTestId("apps-email-card")).toBeNull()
    expect(screen.queryByText("Email")).toBeNull()
  })

  it("lists mailboxes without ever rendering a credential", async () => {
    harness.state = settings({ accounts: [ACCOUNT] })
    renderCard()
    await screen.findByTestId("apps-email-card")
    expect(card()).toHaveTextContent("Work")
    expect(card()).toHaveTextContent("me@example.com")
    expect(card()).not.toHaveTextContent("No mailbox configured yet.")
    expect(card().textContent).not.toContain("super-secret")
  })

  it("notes an inactive store: another user's mailboxes do not feed the sidecar", async () => {
    harness.state = settings({ active: false })
    renderCard()
    await screen.findByTestId("apps-email-card")
    expect(card()).toHaveTextContent("Only the deployment owner's mailboxes feed the running email sidecar.")
  })

  it("creates a mailbox with a write-only password and refreshes the list", async () => {
    const user = userEvent.setup()
    renderCard()
    await screen.findByTestId("apps-email-card")
    await user.click(screen.getByTestId("apps-email-add"))
    await user.type(screen.getByLabelText("Name"), "Work")
    await user.type(screen.getByLabelText("Email address"), "me@example.com")
    await user.type(screen.getByLabelText("IMAP server"), "imap.example.com")
    await user.type(screen.getByLabelText("SMTP server"), "smtp.example.com")
    await user.type(screen.getByLabelText("Password or app password"), "app-password-value")
    await user.click(screen.getByTestId("email-account-save"))

    await waitFor(() =>
      expect(harness.requests.some((entry) => entry.method === "POST" && entry.url === "/api/email/accounts")).toBe(true),
    )
    const post = harness.requests.find((entry) => entry.method === "POST") as { body: Record<string, unknown> }
    expect(post.body.password).toBe("app-password-value")
    // The password input is cleared by the refresh: the card only shows a summary.
    await screen.findByText("Email settings saved.")
    expect(await screen.findByText("Work")).toBeTruthy()
  })

  it("keeps the stored credential on an edit that leaves the password empty", async () => {
    const user = userEvent.setup()
    harness.state = settings({ accounts: [ACCOUNT] })
    renderCard()
    await screen.findByTestId("apps-email-card")
    await user.click(screen.getByRole("button", { name: "Edit" }))
    const password = screen.getByLabelText("Password or app password")
    expect(password).toHaveValue("")
    await user.clear(screen.getByLabelText("Name"))
    await user.type(screen.getByLabelText("Name"), "Personal")
    await user.click(screen.getByTestId("email-account-save"))

    await waitFor(() =>
      expect(harness.requests.some((entry) => entry.method === "PATCH")).toBe(true),
    )
    const patch = harness.requests.find((entry) => entry.method === "PATCH") as { body: Record<string, unknown> }
    expect(patch.body.password).toBeUndefined()
    // The unchanged auth kind is omitted too, so the BFF validates the merged account.
    expect(patch.body.authKind).toBeUndefined()
  })

  it("shows a connection test as its fixed code only", async () => {
    const user = userEvent.setup()
    harness.state = settings({ accounts: [ACCOUNT] })
    renderCard()
    await screen.findByTestId("apps-email-card")
    await user.click(screen.getByRole("button", { name: "Test connection" }))
    expect(await screen.findByText("Connection test failed (smtp_auth).")).toBeTruthy()

    harness.testResult = { ok: true, code: "ok" }
    await user.click(screen.getByRole("button", { name: "Test connection" }))
    expect(await screen.findByText("Connection test succeeded.")).toBeTruthy()
  })

  it("saves the sender policy parsed from its text fields", async () => {
    const user = userEvent.setup()
    renderCard()
    await screen.findByTestId("apps-email-card")
    await user.click(screen.getByTestId("apps-email-policy"))
    await user.type(screen.getByLabelText("Allowed recipients"), "friend@example.com\n@corp.example\n/re:^x@y$/")
    await user.type(screen.getByLabelText("Recipient lists"), "team: a@example.com, b@example.com")
    await user.click(screen.getByLabelText("Also allow each mailbox's own address"))
    await user.click(screen.getByTestId("email-policy-save"))

    await waitFor(() =>
      expect(harness.requests.some((entry) => entry.method === "PUT")).toBe(true),
    )
    const put = harness.requests.find((entry) => entry.method === "PUT") as { body: EmailSenderPolicy }
    expect(put.body.allow).toEqual([
      "friend@example.com",
      { domain: "corp.example" },
      { regex: "re:^x@y$" },
    ])
    expect(put.body.recipientLists).toEqual({ team: ["a@example.com", "b@example.com"] })
    expect(put.body.allowSelf).toBe(true)
    expect(put.body.applyToDrafts).toBe(false)
  })

  it("deletes a mailbox only after the inline confirmation", async () => {
    const user = userEvent.setup()
    harness.state = settings({ accounts: [ACCOUNT] })
    renderCard()
    await screen.findByTestId("apps-email-card")
    await user.click(screen.getByRole("button", { name: "Delete" }))
    expect(harness.requests.some((entry) => entry.method === "DELETE")).toBe(false)
    expect(card()).toHaveTextContent("The stored credential is deleted too")
    await user.click(screen.getByRole("button", { name: "Delete now" }))
    await waitFor(() =>
      expect(harness.requests.some((entry) => entry.method === "DELETE")).toBe(true),
    )
    await screen.findByText("Mailbox deleted.")
  })
})
