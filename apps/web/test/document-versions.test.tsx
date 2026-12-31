import type { DocumentVersionResponse } from "@openchat/contracts"
import { render, screen } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import { DocumentVersions } from "../src/artifacts/DocumentVersions"
import { I18nProvider } from "../src/i18n/provider"

function version(overrides: Partial<DocumentVersionResponse> = {}): DocumentVersionResponse {
  return {
    versionID: "123e4567-e89b-12d3-a456-426614174001",
    documentID: "123e4567-e89b-12d3-a456-426614174000",
    contentID: "a".repeat(64),
    version: 1,
    kind: "markdown",
    createdAt: "2026-12-17T12:00:00.000Z",
    title: "Quarterly notes",
    bytes: 1200,
    url: "https://artifacts.example.test/a",
    expiresAt: "2099-01-01T00:00:00.000Z",
    ...overrides,
  }
}

const HEAD = version({ versionID: "123e4567-e89b-12d3-a456-426614174003", version: 2 })
const OLD = version({ versionID: "123e4567-e89b-12d3-a456-426614174002", version: 1 })

function renderList({
  versions = [HEAD, OLD],
  restoring = false,
}: { versions?: DocumentVersionResponse[]; restoring?: boolean } = {}) {
  const onRestore = vi.fn()
  const view = render(
    <I18nProvider initialLocale="en">
      <DocumentVersions versions={versions} restoring={restoring} onRestore={onRestore} />
    </I18nProvider>,
  )
  return { onRestore, view }
}

describe("document version list", () => {
  it("lists newest first, badges the head and offers restore only for older versions", () => {
    renderList()
    const rows = screen.getAllByTestId("document-version")
    expect(rows.map((row) => row.dataset.version)).toEqual(["2", "1"])
    expect(screen.getAllByTestId("document-current-badge")).toHaveLength(1)
    expect(rows[0]?.querySelector("[data-testid=document-current-badge]")).not.toBeNull()
    expect(screen.getAllByTestId("document-restore")).toHaveLength(1)
    expect(screen.getByRole("button", { name: "Restore version 1" })).toBeInTheDocument()
    expect(screen.getByRole("heading", { name: "Versions" })).toBeInTheDocument()
  })

  it("restores only after the inline confirmation", async () => {
    const user = userEvent.setup()
    const { onRestore } = renderList()
    await user.click(screen.getByRole("button", { name: "Restore version 1" }))
    expect(onRestore).not.toHaveBeenCalled()
    expect(screen.getByText("Restore version 1 as a new version?")).toBeInTheDocument()

    await user.click(screen.getByTestId("document-restore-confirm"))
    expect(onRestore).toHaveBeenCalledWith(OLD)
    expect(screen.queryByText("Restore version 1 as a new version?")).toBeNull()
  })

  it("cancels the confirmation without restoring", async () => {
    const user = userEvent.setup()
    const { onRestore } = renderList()
    await user.click(screen.getByRole("button", { name: "Restore version 1" }))
    await user.click(screen.getByRole("button", { name: "Cancel" }))
    expect(onRestore).not.toHaveBeenCalled()
    expect(screen.queryByTestId("document-restore-confirm")).toBeNull()
    expect(screen.getByRole("button", { name: "Restore version 1" })).toBeInTheDocument()
  })

  it("disables restore while a write is in flight", () => {
    renderList({ restoring: true })
    expect(screen.getByTestId("document-restore")).toBeDisabled()
  })

  it("renders nothing for an empty lineage", () => {
    renderList({ versions: [] })
    expect(screen.queryByRole("heading", { name: "Versions" })).toBeNull()
  })
})
