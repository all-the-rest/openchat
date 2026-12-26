import { act, render, renderHook, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { DeleteAllDataResponse } from "@openchat/contracts"
import type { Locale } from "../src/i18n"
import { I18nProvider } from "../src/i18n/provider"
import { DataDeletionSection } from "../src/settings/DataDeletionSection"
import { useDataDeletion } from "../src/settings/useDataDeletion"

const mocks = vi.hoisted(() => ({ deleteAllData: vi.fn() }))
vi.mock("../src/api/client", () => ({ api: mocks }))

const OK: DeleteAllDataResponse = {
  ok: true,
  partial: false,
  deleted: {
    sessions: 2, schedules: 1, companions: 1, pets: 1, chatFiles: 1,
    artifacts: 1, memory: true, push: 1,
  },
  failed: [],
  skipped: [],
}

function wrap(locale: Locale = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <DataDeletionSection />
    </I18nProvider>,
  )
}

beforeEach(() => {
  mocks.deleteAllData.mockReset()
  mocks.deleteAllData.mockResolvedValue(OK)
})

describe("settings data deletion", () => {
  it("never calls the BFF for a token that came from the island", async () => {
    const { result } = renderHook(() => useDataDeletion(), {
      wrapper: ({ children }) => <I18nProvider initialLocale="en">{children}</I18nProvider>,
    })
    await act(async () => {
      await result.current.run("wrong")
    })
    expect(mocks.deleteAllData).not.toHaveBeenCalled()
    await act(async () => {
      await result.current.run(result.current.token)
    })
    expect(mocks.deleteAllData).toHaveBeenCalledTimes(1)
  })

  it("gates the destructive button on the exact confirmation and links backups", async () => {
    const user = userEvent.setup()
    wrap()
    const button = screen.getByTestId("data-delete-button")
    expect(button).toBeDisabled()
    expect(screen.getByTestId("data-delete-confirm")).toHaveAccessibleName(
      "Type DELETE to confirm",
    )
    expect(screen.getByTestId("data-delete-memory-link")).toHaveAttribute(
      "href", "/api/memory/export",
    )
    expect(screen.getByTestId("data-delete-artifacts-link")).toHaveAttribute("href", "/library")

    await user.type(screen.getByTestId("data-delete-confirm"), "delete")
    expect(button).toBeDisabled()
    await user.clear(screen.getByTestId("data-delete-confirm"))
    await user.type(screen.getByTestId("data-delete-confirm"), "DELETE")
    expect(button).toBeEnabled()
    expect(mocks.deleteAllData).not.toHaveBeenCalled()
  })

  it("shows a pending state with the controls disabled, then a reload prompt", async () => {
    const user = userEvent.setup()
    let resolve!: (value: DeleteAllDataResponse) => void
    mocks.deleteAllData.mockReturnValueOnce(
      new Promise<DeleteAllDataResponse>((done) => { resolve = done }),
    )
    wrap()
    const input = screen.getByTestId("data-delete-confirm") as HTMLInputElement
    const button = screen.getByTestId("data-delete-button")
    await user.type(input, "DELETE")
    await user.click(button)

    expect(screen.getByTestId("data-delete-status")).toHaveTextContent("Deleting data…")
    expect(input).toBeDisabled()
    expect(button).toBeDisabled()
    expect(button).toHaveAttribute("aria-busy", "true")
    expect(mocks.deleteAllData).toHaveBeenCalledTimes(1)

    await act(async () => { resolve(OK) })
    expect(await screen.findByTestId("data-delete-reload")).toBeInTheDocument()
    expect(screen.getByTestId("data-delete-status")).toHaveTextContent(
      "All server-side data was deleted. Reload this page to start fresh.",
    )
    expect(input).toBeEnabled()
    await waitFor(() => expect(button).toHaveAttribute("aria-busy", "false"))
  })

  it("reports a partial cascade with localized area names and no success claim", async () => {
    const user = userEvent.setup()
    mocks.deleteAllData.mockResolvedValueOnce({
      ok: false,
      partial: true,
      deleted: { ...OK.deleted, memory: false, push: 0 },
      failed: ["memory", "push", "mystery"],
      skipped: [],
    })
    wrap()
    await user.type(screen.getByTestId("data-delete-confirm"), "DELETE")
    await user.click(screen.getByTestId("data-delete-button"))

    const status = await screen.findByRole("alert")
    expect(status).toHaveTextContent("memory")
    expect(status).toHaveTextContent("push subscriptions and preferences")
    expect(status).toHaveTextContent("Unknown area")
    expect(status).not.toHaveTextContent("mystery")
    expect(screen.queryByTestId("data-delete-reload")).toBeNull()
  })

  it("reports deployment-wide areas as skipped instead of claiming a full delete", async () => {
    const user = userEvent.setup()
    mocks.deleteAllData.mockResolvedValueOnce({
      ok: false,
      partial: false,
      deleted: { ...OK.deleted, artifacts: 0, memory: false },
      failed: [],
      skipped: ["artifacts", "memory"],
    })
    wrap()
    await user.type(screen.getByTestId("data-delete-confirm"), "DELETE")
    await user.click(screen.getByTestId("data-delete-button"))

    const status = await screen.findByRole("alert")
    expect(status).toHaveTextContent("artifacts")
    expect(status).toHaveTextContent("memory")
    expect(status).toHaveTextContent("left for the administrator")
    expect(status).not.toHaveTextContent("All server-side data was deleted")
    expect(screen.queryByTestId("data-delete-reload")).toBeNull()
  })

  it("reports a refused or failed deletion honestly and stays retryable", async () => {
    const user = userEvent.setup()
    mocks.deleteAllData.mockRejectedValueOnce(new Error("offline"))
    wrap()
    await user.type(screen.getByTestId("data-delete-confirm"), "DELETE")
    await user.click(screen.getByTestId("data-delete-button"))

    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Deletion could not be completed. Your instance is still usable; you can retry.",
    )
    expect(screen.getByTestId("data-delete-button")).toBeEnabled()
    expect(screen.getByTestId("data-delete-confirm")).toBeEnabled()
  })

  it("renders the confirmation copy in German", () => {
    wrap("de")
    expect(screen.getByRole("heading", { name: "Alle Daten löschen" })).toBeInTheDocument()
    expect(screen.getByTestId("data-delete-confirm")).toHaveAccessibleName(
      "DELETE eingeben, um zu bestätigen",
    )
  })
})
