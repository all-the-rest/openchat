import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/client"
import { I18nProvider } from "../src/i18n/provider"
import { LoginPage } from "../src/pages/LoginPage"
import { ThemeProvider } from "../src/theme/provider"

const auth = vi.hoisted(() => ({ signIn: vi.fn() }))

vi.mock("../src/auth/provider", () => ({
  useAuth: () => ({
    status: "unauthenticated",
    user: null,
    signIn: auth.signIn,
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
}))

function AgentsProbe() {
  const location = useLocation()
  return <p>{`agents page${location.hash}`}</p>
}

function ModelsProbe() {
  const location = useLocation()
  return <p>{`models page${location.search}${location.hash}`}</p>
}

function renderLogin(state?: unknown, search = "") {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={[{ pathname: "/login", search, state }]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
            <Route path="/" element={<p>landing page</p>} />
            <Route path="/settings" element={<p>settings page</p>} />
            <Route
              path="/settings/agents"
              element={
                <AgentsProbe />
              }
            />
            <Route path="/settings/models" element={<ModelsProbe />} />
            <Route path="/api/auth/google/callback" element={<ModelsProbe />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByTestId("login-user"), "owner")
  await user.type(screen.getByTestId("login-password"), "secret")
  await user.click(screen.getByTestId("login-submit"))
  await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith("owner", "secret"))
}

beforeEach(() => {
  auth.signIn.mockReset()
})

describe("login form", () => {
  it("focuses the username field and sends both credentials", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin()
    expect(screen.getByTestId("login-user")).toHaveFocus()
    expect(screen.getByTestId("login-user")).toHaveAttribute("autocomplete", "username")
    expect(screen.getByTestId("login-password")).toHaveAttribute(
      "autocomplete",
      "current-password",
    )

    await signIn(user)
  })

  it("keeps the submit button disabled until both fields are filled", async () => {
    const user = userEvent.setup()
    renderLogin()

    const submit = screen.getByTestId("login-submit")
    // Sole login submit is a default-size .btn (40px): 44px on coarse pointers.
    expect(submit).toHaveClass("pointer-coarse:min-h-11")
    expect(submit).toBeDisabled()

    await user.type(screen.getByTestId("login-user"), "owner")
    expect(submit).toBeDisabled()

    await user.type(screen.getByTestId("login-password"), "secret")
    expect(submit).toBeEnabled()
  })
})

describe("login chrome", () => {
  it("shows the wordmark above the card", () => {
    renderLogin()

    const wordmark = screen.getByTestId("login-wordmark")
    const form = screen.getByTestId("login-submit").closest("form")

    expect(wordmark).toHaveTextContent("OpenChat")
    expect(form).not.toBeNull()
    expect(
      wordmark.compareDocumentPosition(form as Node) & Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it("routes both fields through the single-ring focus utility", () => {
    renderLogin()

    for (const testID of ["login-user", "login-password"]) {
      const field = screen.getByTestId(testID)
      expect(field).toHaveClass("field-input")
      // daisyUI 4's `input-bordered` would add a second edge around the ring.
      expect(field).not.toHaveClass("input-bordered")
    }
  })
})

describe("login error codes", () => {
  it.each([
    ["invalid_credentials", new ApiError(400, "Invalid credentials", "invalid_credentials")],
    ["invalid_password", new ApiError(401, "Invalid password", "invalid_password")],
  ])("shows the wrong-credentials message for %s", async (_code, failure) => {
    const user = userEvent.setup()
    auth.signIn.mockRejectedValue(failure)

    renderLogin()
    await user.type(screen.getByTestId("login-user"), "owner")
    await user.type(screen.getByTestId("login-password"), "secret")
    await user.click(screen.getByTestId("login-submit"))

    await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith("owner", "secret"))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Wrong username or password. Try again.",
    )
  })
})

describe("login redirect", () => {
  it("returns to the requested route after signing in", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin({ from: "/settings" })
    await signIn(user)

    expect(await screen.findByText("settings page")).toBeInTheDocument()
  })

  it("preserves a settings sub-route hash through the login round trip (#78)", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin({ from: "/settings/agents#custom-rules" })
    await signIn(user)

    expect(await screen.findByText("agents page#custom-rules")).toBeInTheDocument()
  })

  it("preserves search and hash through the login round trip (#78 fix round)", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin({ from: "/settings/models?tab=all#top" })
    await signIn(user)

    expect(await screen.findByText("models page?tab=all#top")).toBeInTheDocument()
  })

  it("returns to the Google callback preserved in the `from` query (F1 bounce)", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    const callback = "/api/auth/google/callback?code=fake-code-1&state=fake-state-1"
    renderLogin(undefined, `?from=${encodeURIComponent(callback)}`)
    await signIn(user)

    expect(await screen.findByText(`models page?code=fake-code-1&state=fake-state-1`)).toBeInTheDocument()
  })

  it.each([
    ["a protocol-relative query", `?from=${encodeURIComponent("//evil.example/phish")}`],
    ["a backslash query", `?from=${encodeURIComponent("/\\evil.example")}`],
    ["an absolute URL query", `?from=${encodeURIComponent("https://evil.example/phish")}`],
  ])("falls back to the landing page for %s", async (_label, search) => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin(undefined, search)
    await signIn(user)

    expect(await screen.findByText("landing page")).toBeInTheDocument()
  })

  it.each([
    ["a protocol-relative path", { from: "//evil.example" }],
    // Some URL parsers normalise `/\host` to a protocol-relative URL.
    ["a backslash path", { from: "/\\evil.example" }],
    // WHATWG URL parsing strips tab/newline and treats spaces as control
    // chars, so these would otherwise collapse cross-origin (Step-4 Low).
    ["a tab path", { from: "/\t/evil.example" }],
    ["a newline path", { from: "/\n/evil.example" }],
    ["a carriage-return path", { from: "/\r/evil.example" }],
    ["a space path", { from: "/ /evil.example" }],
    ["a javascript scheme", { from: "javascript:alert(1)" }],
    ["an absolute URL", { from: "https://evil.example/phish" }],
    ["a non-string value", { from: 42 }],
    ["an absent state", undefined],
  ])("falls back to the landing page for %s", async (_label, state) => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin(state)
    await signIn(user)

    expect(await screen.findByText("landing page")).toBeInTheDocument()
    expect(screen.queryByText("settings page")).toBeNull()
  })
})
