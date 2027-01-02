import { act, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AuthProvider, useAuth } from "../src/auth/provider"
import { scopedKey, setStorageScope } from "../src/storage/scope"

const fetchMock = vi.fn()

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

let restoreLocation: (() => void) | null = null

/** jsdom has no real navigation; record `assign`/`reload` calls instead. */
function stubAssign(): { assign: ReturnType<typeof vi.fn>; reload: ReturnType<typeof vi.fn> } {
  const original = window.location
  const assign = vi.fn()
  const reload = vi.fn()
  Object.defineProperty(window, "location", {
    configurable: true,
    value: { ...original, href: original.href, assign, reload },
  })
  restoreLocation = () => {
    Object.defineProperty(window, "location", { configurable: true, value: original })
    sessionStorage.clear()
  }
  return { assign, reload }
}

/** Minimal consumer: exposes the state and triggers the login. */
function Probe() {
  const auth = useAuth()
  return (
    <div>
      <p data-testid="status">{auth.status}</p>
      <p data-testid="user">{auth.user ?? "anonymous"}</p>
      <p data-testid="mode">{auth.authMode ?? "none"}</p>
      <button type="button" onClick={() => void auth.signIn("owner", "secret")}>
        sign in
      </button>
      <button type="button" onClick={() => void auth.signOut()}>
        sign out
      </button>
      <button type="button" onClick={() => void auth.retry()}>
        retry
      </button>
    </div>
  )
}

beforeEach(() => {
  setStorageScope(null)
  window.localStorage.clear()
  fetchMock.mockReset()
  fetchMock.mockImplementation((url: string) => {
    if (url === "/api/auth/me") {
      return Promise.resolve(
        jsonResponse({ error: { code: "unauthorized", message: "Authentication required" } }, 401),
      )
    }
    if (url === "/api/auth/login") return Promise.resolve(jsonResponse({ user: "owner" }))
    return Promise.reject(new Error(`unexpected request: ${url}`))
  })
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  restoreLocation?.()
  restoreLocation = null
  vi.unstubAllGlobals()
})

describe("AuthProvider", () => {
  it("sends the username and password and records the authenticated user", async () => {
    const user = userEvent.setup()
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"))
    await user.click(screen.getByRole("button", { name: "sign in" }))

    await waitFor(() => expect(screen.getByTestId("user")).toHaveTextContent("owner"))
    expect(screen.getByTestId("status")).toHaveTextContent("authenticated")

    const loginCall = fetchMock.mock.calls.find(([url]) => url === "/api/auth/login")
    const init = loginCall?.[1] as RequestInit | undefined
    expect(JSON.parse(String(init?.body))).toEqual({ user: "owner", password: "secret" })
  })

  it("clears the in-memory storage scope on sign-out", async () => {
    const user = userEvent.setup()
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"))

    await user.click(screen.getByRole("button", { name: "sign in" }))
    await waitFor(() => expect(screen.getByTestId("user")).toHaveTextContent("owner"))
    expect(scopedKey("openchat.theme")).toBe("openchat.user:owner:openchat.theme")

    // The logout call fails under the default mock; local state is cleared
    // regardless, so no later screen reads the previous account's namespace.
    await user.click(screen.getByRole("button", { name: "sign out" }))
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"))
    expect(scopedKey("openchat.theme")).toBe("openchat.theme")
  })

  it("ignores a stale bootstrap answer that lands after a successful sign-in", async () => {
    // The mount-time /me request can answer 401 long after the login POST
    // succeeded; applying it would bounce the user back to /login.
    const user = userEvent.setup()
    let resolveMe: (response: Response) => void = () => {}
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/auth/me") {
        return new Promise<Response>((resolve) => {
          resolveMe = resolve
        })
      }
      if (url === "/api/auth/login") return Promise.resolve(jsonResponse({ user: "owner" }))
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )

    await user.click(screen.getByRole("button", { name: "sign in" }))
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"))

    await act(async () =>
      resolveMe(
        jsonResponse({ error: { code: "unauthorized", message: "Authentication required" } }, 401),
      ),
    )
    expect(screen.getByTestId("status")).toHaveTextContent("authenticated")
    expect(screen.getByTestId("user")).toHaveTextContent("owner")
  })

  it("records header mode from /me so the SPA can hide the password form", async () => {
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/auth/me") {
        return Promise.resolve(
          jsonResponse({ user: "owner@localhost", role: "user", authMode: "header" }),
        )
      }
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"))
    expect(screen.getByTestId("mode")).toHaveTextContent("header")
  })

  it("full-reloads the current URL once on a header denial instead of opening the login form", async () => {
    const { assign, reload } = stubAssign()
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/auth/me") {
        return Promise.resolve(
          jsonResponse({ error: { code: "no_account_for_identity", message: "no account" } }, 401),
        )
      }
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })

    const first = render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(reload).toHaveBeenCalledTimes(1))
    expect(assign).not.toHaveBeenCalled()
    expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated")
    expect(screen.getByTestId("mode")).toHaveTextContent("header")

    // A dead gate must not cause an endless reload loop on the next mount.
    first.unmount()
    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"))
    expect(reload).toHaveBeenCalledTimes(1)
    expect(assign).not.toHaveBeenCalled()
  })

  it("navigates to the end-session URL on header-mode sign-out", async () => {
    const { assign } = stubAssign()
    const user = userEvent.setup()
    const END = "https://auth.example.com/application/o/logout/"
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/auth/me") {
        return Promise.resolve(
          jsonResponse({ user: "owner@localhost", role: "user", authMode: "header" }),
        )
      }
      if (url === "/api/auth/logout") return Promise.resolve(jsonResponse({ url: END }))
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"))
    await user.click(screen.getByRole("button", { name: "sign out" }))

    await waitFor(() => expect(assign).toHaveBeenCalledWith(END))
    expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated")
    expect(screen.getByTestId("user")).toHaveTextContent("anonymous")
  })

  it("keeps header mode after sign-out when the IdP returns no end-session URL", async () => {
    const { assign } = stubAssign()
    const user = userEvent.setup()
    fetchMock.mockImplementation((url: string) => {
      if (url === "/api/auth/me") {
        return Promise.resolve(
          jsonResponse({ user: "owner@localhost", role: "user", authMode: "header" }),
        )
      }
      if (url === "/api/auth/logout") return Promise.resolve(jsonResponse({}))
      return Promise.reject(new Error(`unexpected request: ${url}`))
    })

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"))
    await user.click(screen.getByRole("button", { name: "sign out" }))

    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"))
    // Not "none": the password form can never succeed behind the gate.
    expect(screen.getByTestId("mode")).toHaveTextContent("header")
    expect(assign).not.toHaveBeenCalled()
  })

  it("keeps known-header network failures retryable without navigation", async () => {
    const { assign, reload } = stubAssign()
    const user = userEvent.setup()
    let fail = false
    fetchMock.mockImplementation((url: string) => {
      if (url !== "/api/auth/me") return Promise.reject(new Error(`unexpected request: ${url}`))
      if (fail) return Promise.reject(new TypeError("network down"))
      return Promise.resolve(
        jsonResponse({ user: "owner@localhost", role: "user", authMode: "header" }),
      )
    })

    render(
      <AuthProvider>
        <Probe />
      </AuthProvider>,
    )
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"))

    fail = true
    await user.click(screen.getByRole("button", { name: "retry" }))

    // A stuck "loading" would be the trap; an error state is retryable.
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("error"))
    expect(assign).not.toHaveBeenCalled()
    expect(reload).not.toHaveBeenCalled()
  })
  it("clears account scope on an ordinary 401 in known header mode without deleting the local draft", async () => {
    const { assign, reload } = stubAssign()
    const user = userEvent.setup()
    fetchMock.mockResolvedValueOnce(jsonResponse({ user: "owner@localhost", role: "user", authMode: "header" }))
    render(<AuthProvider><Probe /></AuthProvider>)
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("authenticated"))
    localStorage.setItem(scopedKey("openchat.draft.new"), "Draft")
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: { code: "unauthorized", message: "Authentication required" } }, 401))
    await user.click(screen.getByRole("button", { name: "retry" }))
    await waitFor(() => expect(screen.getByTestId("status")).toHaveTextContent("unauthenticated"))
    expect(screen.getByTestId("mode")).toHaveTextContent("header")
    expect(screen.getByTestId("user")).toHaveTextContent("anonymous")
    expect(scopedKey("openchat.draft.new")).toBe("openchat.draft.new")
    expect(reload).toHaveBeenCalledTimes(1)
    expect(assign).not.toHaveBeenCalled()
    expect(localStorage.getItem("openchat.user:owner@localhost:openchat.draft.new")).toBe("Draft")
  })

})
