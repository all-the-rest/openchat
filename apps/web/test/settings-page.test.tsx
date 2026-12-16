import { render, screen } from "@testing-library/react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { SettingsIndex } from "../src/settings/SettingsIndex"
import { ThemeProvider } from "../src/theme/provider"

const mocks = vi.hoisted(() => ({
  info: vi.fn(async () => ({
    host: { reachable: true },
    server: { version: "2.2.0", mode: "fake", workspace: "/workspace" },
    models: [],
    agents: [],
    scenario: "default",
    dictation: { enabled: true, maxSeconds: 60, maxBytes: 1024 },
    code: { configured: false, expectedVersion: "2" },
    apps: { available: false },
    artifacts: { available: true },
  })),
  fallback: vi.fn(async () => ({
    configured: false,
    invalid: false,
    chain: [],
    paidDailyCap: 0,
    paidTurnsToday: 0,
    turnsToday: 0,
  })),
}))

vi.mock("../src/api/client", () => ({ api: mocks }))

function wrap(children: ReactNode) {
  return render(
    <ThemeProvider initialTheme="dark">
      <I18nProvider initialLocale="en">
        <MemoryRouter initialEntries={["/settings"]}>{children}</MemoryRouter>
      </I18nProvider>
    </ThemeProvider>,
  )
}

beforeEach(() => {
  window.localStorage.clear()
})

afterEach(() => {
  window.localStorage.clear()
})

describe("settings overview (#78)", () => {
  it("renders the read-only server status", async () => {
    wrap(<SettingsIndex />)
    const status = await screen.findByTestId("server-status")
    expect(status).toHaveTextContent("Server status")
    expect(screen.getByTestId("status-version")).toHaveTextContent("2.2.0")
    expect(screen.getByTestId("status-host")).toHaveTextContent("Host reachable")
    expect(screen.getByTestId("status-dictation")).toHaveTextContent("Available")
    expect(screen.getByTestId("status-documents")).toHaveTextContent("Available")
  })

  it("reports a failed status read without hiding the block", async () => {
    mocks.info.mockRejectedValueOnce(new Error("offline"))
    wrap(<SettingsIndex />)
    expect(await screen.findByTestId("server-status")).toHaveTextContent(
      "Server status could not be loaded.",
    )
  })
})
