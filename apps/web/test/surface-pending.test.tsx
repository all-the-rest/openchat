import { render, screen, waitFor } from "@testing-library/react"
import { MemoryRouter, Route, Routes } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { SurfaceProvider } from "../src/surface/SurfaceProvider"
import { AppsRoute } from "../src/surface/SurfaceRoutes"
import { I18nProvider } from "../src/i18n/provider"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({ info: vi.fn() }))

vi.mock("../src/api/client", () => ({ api: mocks }))

beforeEach(() => {
  mocks.info.mockReset()
  // Never settles: the route stays in its pending state for the assertion.
  mocks.info.mockReturnValue(new Promise(() => {}))
})

describe("pending surface", () => {
  it("announces the pending surface with the localized loading text", async () => {
    render(
      <ThemeProvider initialTheme="dark">
        <I18nProvider initialLocale="en">
          <MemoryRouter initialEntries={["/apps"]}>
            <SurfaceProvider>
              <Routes>
                <Route path="/apps" element={<AppsRoute />} />
              </Routes>
            </SurfaceProvider>
          </MemoryRouter>
        </I18nProvider>
      </ThemeProvider>,
    )

    const status = await screen.findByRole("status")
    await waitFor(() => expect(status).toHaveTextContent("Loading…"))
    expect(status.querySelector(".loading-spinner")).not.toBeNull()
  })
})
