import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter, Route, Routes } from "react-router-dom"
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
    authMode: undefined,
    signIn: auth.signIn,
    signOut: vi.fn(),
    retry: vi.fn(),
  }),
  reloadForGate: vi.fn(),
}))

beforeEach(() => {
  auth.signIn.mockReset()
})

function renderLogin() {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/login"]}>
          <Routes>
            <Route path="/login" element={<LoginPage />} />
          </Routes>
        </MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

async function fill(user: ReturnType<typeof userEvent.setup>) {
  await user.type(screen.getByTestId("login-email"), "owner@localhost")
  await user.type(screen.getByTestId("login-password"), "secret")
}

describe("login pending state", () => {
  it("keeps the submit focusable and guarded against a second submit", async () => {
    const user = userEvent.setup()
    auth.signIn.mockReturnValue(new Promise(() => {}))
    renderLogin()
    await fill(user)

    const submit = screen.getByTestId("login-submit")
    await user.click(submit)

    // aria-disabled, not disabled: the button keeps keyboard focus while the
    // request is in flight, so a failure does not strand the user on <body>.
    expect(auth.signIn).toHaveBeenCalledTimes(1)
    expect(submit).toBeEnabled()
    expect(submit).toHaveAttribute("aria-disabled", "true")
    expect(submit).toHaveAttribute("aria-busy", "true")
    expect(submit).toHaveFocus()

    await user.click(submit)
    expect(auth.signIn).toHaveBeenCalledTimes(1)
  })

  it("keeps focus on the submit when a sign-in fails", async () => {
    const user = userEvent.setup()
    auth.signIn.mockImplementation(() =>
      Promise.reject(new ApiError(401, "Invalid password", "invalid_password")),
    )
    renderLogin()
    await fill(user)

    const submit = screen.getByTestId("login-submit")
    await user.click(submit)

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Wrong email or password. Try again.",
    )
    expect(submit).toHaveFocus()
    expect(submit).toHaveAttribute("aria-busy", "false")
  })
})
