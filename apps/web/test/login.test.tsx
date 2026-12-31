import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes, useLocation } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/client"
import { I18nProvider } from "../src/i18n/provider"
import { LoginPage, LoginReturnRedirect } from "../src/pages/LoginPage"
import { ThemeProvider } from "../src/theme/provider"

const auth = vi.hoisted(() => ({
  signIn: vi.fn(),
  authMode: undefined as string | undefined,
  reloadForGate: vi.fn(),
}))

vi.mock("../src/auth/provider", () => ({
  useAuth: () => ({
    status: "unauthenticated",
    user: null,
    authMode: auth.authMode,
    signIn: auth.signIn,
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
  reloadForGate: () => auth.reloadForGate(),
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
            {/* No callback route on purpose (F1): the real App has none, so
                a router navigate to the callback renders nothing here (the
                not-found catch-all in App) — the full-navigation pins below
                distinguish assign from router navigate by that absence. */}
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

async function signIn(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByTestId("login-email"), "owner@localhost")
  await user.type(screen.getByTestId("login-password"), "secret")
  await user.click(screen.getByTestId("login-submit"))
  await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith("owner@localhost", "secret"))
}

let restoreLocation: (() => void) | null = null

/**
 * jsdom's `Location.assign` cannot be spied on (non-configurable), so swap
 * the whole `window.location` for a recording stand-in (the apps-google
 * pattern); MemoryRouter never reads the real location. Restored in
 * `afterEach` so a failing assertion cannot leak the stub.
 */
function stubLocationAssign(): ReturnType<typeof vi.fn> {
  const original = window.location
  const assign = vi.fn()
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...original, href: original.href, assign },
  })
  restoreLocation = () => {
    Object.defineProperty(window, "location", { configurable: true, value: original })
  }
  return assign
}

afterEach(() => {
  restoreLocation?.()
  restoreLocation = null
})

beforeEach(() => {
  auth.signIn.mockReset()
  auth.reloadForGate.mockReset()
  auth.authMode = undefined
})

describe("login form", () => {
  it("shows the gate re-entry view instead of a password form in header mode", async () => {
    const user = userEvent.setup()
    auth.authMode = "header"
    renderLogin()

    expect(screen.queryByTestId("login-email")).toBeNull()
    expect(screen.queryByTestId("login-password")).toBeNull()
    await user.click(screen.getByTestId("login-header-sign-in"))
    expect(auth.reloadForGate).toHaveBeenCalledTimes(1)
  })

  it("focuses the email field and sends both credentials", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)

    renderLogin()
    expect(screen.getByTestId("login-email")).toHaveFocus()
    expect(screen.getByTestId("login-email")).toHaveAttribute("type", "email")
    expect(screen.getByTestId("login-email")).toHaveAttribute("autocomplete", "username")
    expect(screen.getByTestId("login-password")).toHaveAttribute(
      "autocomplete",
      "current-password",
    )

    await signIn(user)
  })

  it("submits a Basic-mode login name without an @", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)
    renderLogin()

    // Basic mode authenticates as OPENCHAT_USER ("owner"), not an email; the
    // client cannot know the mode, so it must not reject the value.
    await user.type(screen.getByTestId("login-email"), "owner")
    await user.type(screen.getByTestId("login-password"), "secret")
    await user.click(screen.getByTestId("login-submit"))

    await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith("owner", "secret"))
    expect(screen.queryByRole("alert")).toBeNull()
  })

  it("trims surrounding spaces before signing in", async () => {
    const user = userEvent.setup()
    auth.signIn.mockResolvedValue(undefined)
    renderLogin()

    await user.type(screen.getByTestId("login-email"), "  owner@localhost  ")
    await user.type(screen.getByTestId("login-password"), "secret")
    await user.click(screen.getByTestId("login-submit"))

    await waitFor(() =>
      expect(auth.signIn).toHaveBeenCalledWith("owner@localhost", "secret"),
    )
  })

  it("keeps the submit button disabled until both fields are filled", async () => {
    const user = userEvent.setup()
    renderLogin()

    const submit = screen.getByTestId("login-submit")
    // Sole login submit is a default-size .btn (40px): 44px on coarse pointers.
    expect(submit).toHaveClass("pointer-coarse:min-h-11")
    expect(submit).toBeDisabled()

    await user.type(screen.getByTestId("login-email"), "owner@localhost")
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

    for (const testID of ["login-email", "login-password"]) {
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
    await user.type(screen.getByTestId("login-email"), "owner@localhost")
    await user.type(screen.getByTestId("login-password"), "secret")
    await user.click(screen.getByTestId("login-submit"))

    await waitFor(() => expect(auth.signIn).toHaveBeenCalledWith("owner@localhost", "secret"))
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Wrong email or password. Try again.",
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
    const assign = stubLocationAssign()

    renderLogin({ from: "/settings/models?tab=all#top" })
    await signIn(user)

    expect(await screen.findByText("models page?tab=all#top")).toBeInTheDocument()
    // A non-callback target keeps the router navigate: no full navigation.
    expect(assign).not.toHaveBeenCalled()
  })

  // Distinct callback target per variant: the helper single-flights per
  // exact target within a page realm, and this file's realm persists
  // across its (a real flow's realm dies on the navigation itself).
  it.each([
    [
      "query",
      undefined,
      `?from=${encodeURIComponent("/api/auth/google/callback?code=fake-code-query&state=fake-state-query")}`,
      "/api/auth/google/callback?code=fake-code-query&state=fake-state-query",
    ],
    [
      "router state",
      { from: "/api/auth/google/callback?code=fake-code-state&state=fake-state-state" },
      "",
      "/api/auth/google/callback?code=fake-code-state&state=fake-state-state",
    ],
  ])(
    "full-navigates to the Google callback preserved in the %s form, never router-navigates (F1)",
    async (_label, state, search, callback) => {
      const user = userEvent.setup()
      auth.signIn.mockResolvedValue(undefined)
      const assign = stubLocationAssign()

      renderLogin(state, search)
      await signIn(user)

      await waitFor(() => expect(assign).toHaveBeenCalledWith(callback))
      expect(assign).toHaveBeenCalledTimes(1)
      // The stubbed full navigation does not unmount the SPA: the login
      // form still standing proves the router never navigated (the real
      // App has no callback route, so a router navigate would have
      // unmounted it onto the not-found catch-all and stranded the pair).
      expect(screen.getByTestId("login-email")).toBeInTheDocument()
    },
  )

  it.each([
    [
      "a callback-prefixed path",
      "/api/auth/google/callback-evil?code=fake-code-1&state=fake-state-1",
    ],
    [
      "a callback sub-path",
      "/api/auth/google/callback/extra?code=fake-code-1&state=fake-state-1",
    ],
  ])(
    "router-navigates (no full navigation) for %s — exact pathname only (F1)",
    async (_label, from) => {
      const user = userEvent.setup()
      auth.signIn.mockResolvedValue(undefined)
      const assign = stubLocationAssign()

      renderLogin({ from })
      await signIn(user)

      // Router navigate unmounts the login form onto the unmatched path.
      await waitFor(() => expect(screen.queryByTestId("login-email")).toBeNull())
      expect(assign).not.toHaveBeenCalled()
    },
  )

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

describe("authenticated login return (App site, F1)", () => {
  // The exact element `App.tsx` renders for an authenticated `/login`
  // visit, in a router with no callback route (as in App): a router
  // navigate to the callback would render nothing here — the not-found
  // catch-all in the real shell — and the exchange would never fire.
  function renderReturnRedirect(state?: unknown, search = "") {
    return render(
      <MemoryRouter initialEntries={[{ pathname: "/login", search, state }]}>
        <Routes>
          <Route path="/login" element={<LoginReturnRedirect />} />
          <Route path="/" element={<p>landing page</p>} />
          <Route path="/settings/models" element={<ModelsProbe />} />
        </Routes>
      </MemoryRouter>,
    )
  }

  it("full-navigates an authenticated /login?from=callback visit to the BFF callback", async () => {
    const assign = stubLocationAssign()
    const callback = "/api/auth/google/callback?code=fake-code-app&state=fake-state-app"

    renderReturnRedirect(undefined, `?from=${encodeURIComponent(callback)}`)

    await waitFor(() => expect(assign).toHaveBeenCalledWith(callback))
    expect(assign).toHaveBeenCalledTimes(1)
    expect(screen.queryByText("landing page")).not.toBeInTheDocument()
  })

  it("router-navigates an authenticated non-callback return as before", async () => {
    const assign = stubLocationAssign()

    renderReturnRedirect({ from: "/settings/models?tab=all#top" })

    expect(await screen.findByText("models page?tab=all#top")).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })
})
