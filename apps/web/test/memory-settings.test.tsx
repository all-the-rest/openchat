import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { I18nProvider } from "../src/i18n/provider"
import { MemorySettings } from "../src/settings/MemorySettings"

/**
 * The shared-memory master switch (#74): a real BFF setting that never
 * rewrites saved facts, with the own-notes honesty copy.
 */
const fetchMock = vi.fn()

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function requestUrl(input: unknown): string {
  return typeof input === "string" ? input : String((input as Request).url)
}

beforeEach(() => {
  fetchMock.mockReset()
  vi.stubGlobal("fetch", fetchMock)
})

afterEach(() => {
  vi.unstubAllGlobals()
})

function renderSection(locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter>
        <MemorySettings />
      </MemoryRouter>
    </I18nProvider>,
  )
}

describe("memory settings switch", () => {
  it("loads the switch, saves a change and keeps the facts-are-not-rewritten copy", async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url !== "/api/memory/settings") throw new Error(`unexpected request: ${url}`)
      if ((init?.method ?? "GET") === "GET") return json({ sharedMemory: true })
      expect(JSON.parse(String(init?.body))).toEqual({ sharedMemory: false })
      return json({ sharedMemory: false })
    })
    renderSection()
    const toggle = await screen.findByTestId("memory-settings-shared")
    expect(toggle).toBeChecked()
    expect(screen.getByText(/not changed or deleted/)).toBeInTheDocument()
    await user.click(toggle)
    await waitFor(() => expect(toggle).not.toBeChecked())
    expect(screen.getByTestId("memory-settings-status")).toHaveTextContent(
      "Memory setting saved.",
    )
  })

  it("keeps the switch position and reports a failed save", async () => {
    const user = userEvent.setup()
    fetchMock.mockImplementation(async (input: unknown, init?: RequestInit) => {
      const url = requestUrl(input)
      if (url !== "/api/memory/settings") throw new Error(`unexpected request: ${url}`)
      if ((init?.method ?? "GET") === "GET") return json({ sharedMemory: true })
      return json({ error: { code: "internal", message: "nope" } }, 500)
    })
    renderSection()
    const toggle = await screen.findByTestId("memory-settings-shared")
    await user.click(toggle)
    await waitFor(() =>
      expect(screen.getByText("The memory setting could not be saved.")).toBeInTheDocument(),
    )
    expect(toggle).toBeChecked()
    expect(screen.getByTestId("memory-settings-status")).toBeEmptyDOMElement()
  })

  it("retries a failed load", async () => {
    const user = userEvent.setup()
    let calls = 0
    fetchMock.mockImplementation(async (input: unknown) => {
      const url = requestUrl(input)
      if (url !== "/api/memory/settings") throw new Error(`unexpected request: ${url}`)
      calls += 1
      return calls === 1 ? json({ error: { code: "internal" } }, 500) : json({ sharedMemory: true })
    })
    renderSection()
    expect(
      await screen.findByText("The memory settings could not be loaded."),
    ).toBeInTheDocument()
    await user.click(screen.getByTestId("memory-settings-retry"))
    expect(await screen.findByTestId("memory-settings-shared")).toBeChecked()
  })

  it("shows the honest unsupported note instead of a dead switch", async () => {
    fetchMock.mockImplementation(async () =>
      json({ error: { code: "unsupported", message: "no" } }, 501))
    renderSection()
    expect(
      await screen.findByText("Memory settings are not available on this server."),
    ).toBeInTheDocument()
    expect(screen.queryByTestId("memory-settings-shared")).not.toBeInTheDocument()
    // The archive link stays: the owner can still browse what is saved.
    expect(screen.getByTestId("memory-settings-archive")).toHaveAttribute("href", "/memory")
  })

  it("renders the German copy", async () => {
    fetchMock.mockImplementation(async () => json({ sharedMemory: true }))
    renderSection("de")
    expect(await screen.findByText("Gedächtnis mit Agenten teilen")).toBeInTheDocument()
    expect(screen.getByText(/nicht geändert oder gelöscht/)).toBeInTheDocument()
    expect(screen.getByTestId("memory-settings-archive")).toHaveTextContent(
      "Gedächtnisarchiv öffnen",
    )
  })
})
