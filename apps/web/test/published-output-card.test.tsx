import { fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { describe, expect, it, vi } from "vitest"
import type { GeneratedOutput, ToolPart } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { MessagePart } from "../src/render/MessagePart"
import { PublishedOutputCard } from "../src/render/PublishedOutputCard"
import { publishedOutputPath } from "../src/api/published-outputs"

const mocks = vi.hoisted(() => ({ download: vi.fn(), saveBlob: vi.fn() }))
vi.mock("../src/api/published-outputs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/published-outputs")>()
  return { ...actual, downloadPublishedOutput: mocks.download }
})
vi.mock("../src/artifacts/files", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/artifacts/files")>()
  return { ...actual, saveBlob: mocks.saveBlob }
})
const output: GeneratedOutput = {
  id: "a".repeat(32), sha256: "b".repeat(64), displayName: "report.pdf",
  mime: "application/pdf", byteLength: 123,
}

describe("published output card", () => {
  it("renders authenticated typed output directly with no assistant prose, and not for unfinished calls", async () => {
    const part: ToolPart = { type: "tool", id: "p1", callID: "c1", name: "publish", status: "success", generatedOutput: output, generatedOutputBefore: "42" }
    function view(status: ToolPart["status"]) {
      return <I18nProvider initialLocale="en"><MessagePart part={{ ...part, status }} streaming={false} sessionID="s1" /></I18nProvider>
    }
    const { rerender } = render(view("running"))
    expect(screen.queryByTestId("published-output-card")).toBeNull()
    rerender(view("success"))
    expect(screen.getByTestId("tool-card")).toBeTruthy()
    expect(screen.getByTestId("published-output-card")).toHaveTextContent("report.pdf")
    const blob = new Blob(["fixture"], { type: "application/octet-stream" })
    mocks.download.mockResolvedValueOnce(blob)
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "report.pdf"))
    expect(mocks.download).toHaveBeenLastCalledWith("s1", output.id, "42")
    rerender(view("error"))
    expect(screen.queryByTestId("published-output-card")).toBeNull()
  })

  it("shows a direct PDF download without loading a preview", async () => {
    const blob = new Blob(["fixture report"], { type: "application/octet-stream" })
    mocks.download.mockResolvedValueOnce(blob)
    const { container } = render(<I18nProvider initialLocale="en">
      <PublishedOutputCard sessionID="s1" output={output} before="42" />
    </I18nProvider>)
    expect(screen.getByText("report.pdf")).toBeTruthy()
    expect(container.querySelector("iframe, img")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "report.pdf"))
    expect(mocks.download).toHaveBeenCalledWith("s1", output.id, "42")
  })

  it("uses the same-origin normalized PNG preview with a bounded page hint", () => {
    const png = { ...output, displayName: "picture.png", mime: "image/png" as const }
    render(<I18nProvider initialLocale="en">
      <PublishedOutputCard sessionID="s1" output={png} before="42" />
    </I18nProvider>)
    const image = screen.getByRole("img", { name: "picture.png" })
    expect(image.getAttribute("loading")).toBe("lazy")
    expect(image.getAttribute("src")).toBe(publishedOutputPath("s1", png.id, "preview", "42"))
    fireEvent.error(image)
    expect(screen.queryByRole("img", { name: "picture.png" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(screen.getByRole("img", { name: "picture.png" }).getAttribute("src")).toBe(publishedOutputPath("s1", png.id, "preview", "42"))
  })
})
