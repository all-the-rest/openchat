import { render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, expect, it, vi } from "vitest"
import App from "../src/App"

const auth = vi.hoisted(() => ({ status: "loading" as "loading" | "error", retry: vi.fn() }))
vi.mock("../src/auth/provider", () => ({
  AuthProvider: ({ children }: { children: ReactNode }) => children,
  useAuth: () => auth,
}))

afterEach(() => { localStorage.clear(); document.title = "OpenChat"; auth.status = "loading" })

it("announces the localized boot and retry state in the document title", () => {
  localStorage.setItem("openchat.locale", "de")
  document.title = "OpenChat"
  const view = () => <MemoryRouter initialEntries={["/c/fixture"]}><App /></MemoryRouter>
  const { rerender, unmount } = render(view())
  expect(screen.getByText("Wird geladen…")).toBeVisible()
  expect(document.title).toBe("Wird geladen…")
  expect(document.documentElement.lang).toBe("de")
  auth.status = "error"
  rerender(view())
  expect(screen.getByRole("alert")).toHaveTextContent("Die App konnte den Server nicht erreichen.")
  expect(document.title).toBe("Die App konnte den Server nicht erreichen.")
  auth.status = "loading"
  rerender(view())
  expect(document.title).toBe("Wird geladen…")
  unmount()
  expect(document.title).toBe("OpenChat")
})
