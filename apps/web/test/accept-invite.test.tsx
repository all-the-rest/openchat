import { act, render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import type { InviteAcceptRequest, LoginResponse } from "@openchat/contracts"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/client"
import { I18nProvider } from "../src/i18n/provider"
import {
  AcceptInvitePage,
  type AcceptInviteApi,
  type AcceptInvitePageProps,
} from "../src/pages/AcceptInvitePage"
import { ThemeProvider } from "../src/theme/provider"

const authMock = vi.hoisted(() => ({
  authMode: undefined as string | undefined,
  reloadForGate: vi.fn(),
}))

vi.mock("../src/auth/provider", () => ({
  useAuthOrNull: () =>
    authMock.authMode ? { authMode: authMock.authMode, retry: vi.fn() } : null,
  reloadForGate: () => authMock.reloadForGate(),
}))

const TOKEN = "abcDEF0123456789_-abcDEF0123456789_-abcDEF012"
const accepted: LoginResponse = { user: "new@example.com", role: "user" }

function renderPage(
  props: Partial<AcceptInvitePageProps> = {},
  entry = `/accept-invite#token=${TOKEN}`,
  locale: "en" | "de" = "en",
) {
  return render(
    <ThemeProvider initialTheme="light">
      <I18nProvider locale={locale}>
        <MemoryRouter initialEntries={[entry]}>
          <Routes>
            <Route path="/accept-invite" element={<AcceptInvitePage {...props} />} />
            <Route path="/" element={<p>Inside the app</p>} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

/** Rejects inside the call so no promise is left unhandled before submit. */
function clientFor(failure?: Error): AcceptInviteApi {
  return {
    acceptInvite: vi.fn(async (_body: InviteAcceptRequest): Promise<LoginResponse> => {
      if (failure) throw failure
      return accepted
    }),
  }
}

async function fillAndSubmit(): Promise<void> {
  const user = userEvent.setup()
  await user.type(screen.getByTestId("accept-invite-email"), "new@example.com")
  await user.type(screen.getByTestId("accept-invite-password"), "new-password-123")
  await user.click(screen.getByTestId("accept-invite-submit"))
}

beforeEach(() => {
  authMock.authMode = undefined
  authMock.reloadForGate.mockReset()
})

describe("accept-invite screen", () => {
  it("binds the current identity without a password form in header mode", async () => {
    authMock.authMode = "header"
    const client = clientFor()
    const onAccepted = vi.fn(async () => undefined)
    renderPage({ client, onAccepted })

    expect(screen.queryByTestId("accept-invite-password")).toBeNull()
    expect(screen.getByTestId("accept-invite-identity-hint")).toBeVisible()

    const user = userEvent.setup()
    await user.type(screen.getByTestId("accept-invite-email"), "new@example.com")
    await user.click(screen.getByTestId("accept-invite-submit"))

    expect(client.acceptInvite).toHaveBeenCalledWith({
      token: TOKEN,
      email: "new@example.com",
    })
    expect(onAccepted).toHaveBeenCalledTimes(1)
    expect(await screen.findByText("Inside the app")).toBeInTheDocument()
  })

  it("explains a missing trusted identity instead of showing a password form", async () => {
    authMock.authMode = "header"
    const client = clientFor(new ApiError(401, "upstream detail", "identity_required"))
    renderPage({ client })

    const user = userEvent.setup()
    await user.type(screen.getByTestId("accept-invite-email"), "new@example.com")
    await user.click(screen.getByTestId("accept-invite-submit"))

    const error = await screen.findByTestId("accept-invite-error")
    expect(error).toHaveTextContent("could not be verified")
    expect(error).not.toHaveTextContent("upstream detail")
  })

  it("refuses an incomplete link without calling the BFF", () => {
    const client = clientFor()
    renderPage({ client }, "/accept-invite")
    expect(screen.getByTestId("accept-invite-error")).toHaveTextContent("incomplete")
    expect(screen.getByTestId("accept-invite-submit")).toBeDisabled()
    // The reason is programmatically tied to the disabled field, and the
    // reason itself is a polite status, not an alert fired at page load.
    const email = screen.getByTestId("accept-invite-email")
    expect(email).toBeDisabled()
    expect(email).toHaveAttribute("aria-describedby", "accept-invite-error")
    expect(screen.getByTestId("accept-invite-error")).toHaveAttribute("role", "status")
    expect(client.acceptInvite).not.toHaveBeenCalled()
  })

  it("moves focus to the error after a failed acceptance", async () => {
    const client = clientFor(new ApiError(400, "upstream detail", "invite_invalid"))
    renderPage({ client })
    await fillAndSubmit()
    expect(await screen.findByTestId("accept-invite-error")).toHaveFocus()
  })

  it("keeps the pending submit in the tab order and submits only once", async () => {
    let settle: (value: LoginResponse) => void = () => {}
    const client: AcceptInviteApi = {
      acceptInvite: vi.fn(
        () =>
          new Promise<LoginResponse>((resolve) => {
            settle = resolve
          }),
      ),
    }
    renderPage({ client, onAccepted: async () => undefined })
    const user = userEvent.setup()
    await user.type(screen.getByTestId("accept-invite-email"), "new@example.com")
    await user.type(screen.getByTestId("accept-invite-password"), "new-password-123")
    await user.click(screen.getByTestId("accept-invite-submit"))

    // aria-disabled, not disabled: the focused button stays in the tab order.
    const submit = screen.getByTestId("accept-invite-submit")
    expect(submit).not.toBeDisabled()
    expect(submit).toHaveAttribute("aria-disabled", "true")
    expect(submit).toHaveAttribute("aria-busy", "true")
    await user.click(submit)
    expect(client.acceptInvite).toHaveBeenCalledTimes(1)

    await act(async () => settle(accepted))
    expect(await screen.findByText("Inside the app")).toBeInTheDocument()
  })

  it("accepts the token, refreshes auth and enters the app", async () => {
    const client = clientFor()
    const onAccepted = vi.fn(async () => undefined)
    renderPage({ client, onAccepted })
    expect(screen.getByTestId("accept-invite-email")).toHaveFocus()

    await fillAndSubmit()

    expect(client.acceptInvite).toHaveBeenCalledWith({
      token: TOKEN,
      email: "new@example.com",
      password: "new-password-123",
    })
    expect(onAccepted).toHaveBeenCalledTimes(1)
    expect(await screen.findByText("Inside the app")).toBeInTheDocument()
  })

  it("rejects a short password locally and never calls the BFF", async () => {
    const client = clientFor()
    renderPage({ client })
    const user = userEvent.setup()
    await user.type(screen.getByTestId("accept-invite-email"), "new@example.com")
    await user.type(screen.getByTestId("accept-invite-password"), "short")
    await user.click(screen.getByTestId("accept-invite-submit"))
    expect(await screen.findByTestId("accept-invite-error")).toHaveTextContent(
      "at least 8 characters",
    )
    expect(client.acceptInvite).not.toHaveBeenCalled()
  })

  it("maps a used or expired invite to a fixed message", async () => {
    const client = clientFor(new ApiError(400, "upstream secret detail", "invite_invalid"))
    renderPage({ client })

    await fillAndSubmit()

    const error = await screen.findByTestId("accept-invite-error")
    expect(error).toHaveTextContent("invalid, expired or already used")
    expect(error).not.toHaveTextContent("upstream")
    expect(client.acceptInvite).toHaveBeenCalledTimes(1)
  })

  it("maps throttling and provisioning failures to their own messages", async () => {
    const throttled = clientFor(new ApiError(429, "slow down", "too_many_requests"))
    const { unmount } = renderPage({ client: throttled })
    await fillAndSubmit()
    expect(await screen.findByTestId("accept-invite-error")).toHaveTextContent("Too many attempts")
    unmount()

    const failed = clientFor(new ApiError(503, "upstream detail", "provisioning_unavailable"))
    renderPage({ client: failed })
    await fillAndSubmit()
    const error = await screen.findByTestId("accept-invite-error")
    expect(error).toHaveTextContent("temporarily unavailable")
    expect(error).not.toHaveTextContent("upstream")
  })

  it("uses German strings on the accept screen", () => {
    const client = clientFor()
    renderPage({ client }, `/accept-invite#token=${TOKEN}`, "de")
    expect(screen.getByText("Einladung annehmen")).toBeInTheDocument()
    expect(screen.getByTestId("accept-invite-submit")).toHaveTextContent("Konto erstellen")
    expect(screen.getByText("Mindestens 8 Zeichen verwenden.")).toBeInTheDocument()
  })
})
