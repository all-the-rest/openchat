import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { GeneratedOutput, ToolPart } from "@openchat/contracts"
import { I18nProvider } from "../src/i18n/provider"
import { MessagePart } from "../src/render/MessagePart"
import { PublishedOutputCard } from "../src/render/PublishedOutputCard"
import { publishedOutputPath } from "../src/api/published-outputs"

const mocks = vi.hoisted(() => ({ download: vi.fn(), saveBlob: vi.fn(), auth: { user: "a", status: "authenticated" } }))
vi.mock("../src/api/published-outputs", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/published-outputs")>()
  return { ...actual, downloadPublishedOutput: mocks.download }
})
vi.mock("../src/artifacts/files", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/artifacts/files")>()
  return { ...actual, saveBlob: mocks.saveBlob }
})
vi.mock("../src/auth/provider", () => ({ useAuthOrNull: () => mocks.auth }))

beforeEach(() => {
  vi.clearAllMocks()
  mocks.auth.user = "a"
})

const output: GeneratedOutput = {
  id: "a".repeat(32), sha256: "b".repeat(64), displayName: "report.pdf",
  mime: "application/pdf", byteLength: 123,
}

describe("published output card", () => {
  it("renders authenticated typed output directly with no assistant prose, and not for unfinished calls", async () => {
    const part: ToolPart = { type: "tool", id: "p1", callID: "c1", name: "code", status: "success", generatedOutput: output, generatedOutputBefore: "42" }
    function view(status: ToolPart["status"]) {
      return <I18nProvider initialLocale="en"><MessagePart part={{ ...part, status }} streaming={false} sessionID="s1" /></I18nProvider>
    }
    const { rerender } = render(view("running"))
    expect(screen.queryByTestId("published-output-card")).toBeNull()
    rerender(view("success"))
    expect(screen.getByTestId("tool-card")).toBeTruthy()
    expect(screen.getByTestId("published-output-card")).toHaveTextContent("report.pdf")
    const blob = new Blob(["x".repeat(output.byteLength)], { type: "application/octet-stream" })
    mocks.download.mockResolvedValueOnce(blob)
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "report.pdf"))
    expect(mocks.download).toHaveBeenLastCalledWith("s1", output.id, "42", expect.any(AbortSignal))
    rerender(view("error"))
    expect(screen.queryByTestId("published-output-card")).toBeNull()
  })

  it("does not display publication metadata from an unrelated tool", () => {
    const part: ToolPart = { type: "tool", id: "p1", callID: "c1", name: "read_file", status: "success",
      generatedOutput: output, generatedOutputBefore: "42" }
    render(<I18nProvider initialLocale="en"><MessagePart part={part} streaming={false} sessionID="s1" /></I18nProvider>)
    expect(screen.getByTestId("tool-card")).toBeTruthy()
    expect(screen.queryByTestId("published-output-card")).toBeNull()
    expect(mocks.download).not.toHaveBeenCalled()
  })

  it("shows a direct PDF download without loading a preview", async () => {
    const blob = new Blob(["y".repeat(output.byteLength)], { type: "application/octet-stream" })
    mocks.download.mockResolvedValueOnce(blob)
    const { container } = render(<I18nProvider initialLocale="en">
      <PublishedOutputCard sessionID="s1" output={output} before="42" />
    </I18nProvider>)
    expect(screen.getByText("report.pdf")).toBeTruthy()
    expect(screen.getByText(/^PDF · /)).toBeTruthy()
    expect(container.querySelector("iframe, img")).toBeNull()
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "report.pdf"))
    expect(mocks.download).toHaveBeenCalledWith("s1", output.id, "42", expect.any(AbortSignal))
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
    expect(screen.getByRole("status")).toHaveTextContent("The artifact could not be loaded")
    expect(screen.queryByRole("img", { name: "picture.png" })).toBeNull()
    fireEvent.click(screen.getByRole("button", { name: "Retry" }))
    expect(screen.getByRole("img", { name: "picture.png" }).getAttribute("src")).toBe(publishedOutputPath("s1", png.id, "preview", "42"))
  })

  it("aborts a pending download when the account scope changes and ignores its late success", async () => {
    let finish!: (value: Blob) => void
    mocks.download.mockImplementationOnce(() => new Promise<Blob>((resolve) => { finish = resolve }))
    const view = () => <I18nProvider initialLocale="en">
      <PublishedOutputCard sessionID="s1" output={output} before="42" />
    </I18nProvider>
    const { rerender } = render(view())
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    const signal = mocks.download.mock.calls[0]![3] as AbortSignal
    expect(signal.aborted).toBe(false)
    mocks.auth.user = "b"
    rerender(view())
    expect(signal.aborted).toBe(true)
    await act(async () => finish(new Blob(["x".repeat(output.byteLength)])))
    expect(mocks.saveBlob).not.toHaveBeenCalled()
    expect(screen.getByRole("button", { name: "Download" })).toBeEnabled()
  })

  it("rejects a truncated download and makes an explicit retry possible", async () => {
    mocks.download.mockResolvedValueOnce(new Blob(["short"]))
    render(<I18nProvider initialLocale="en">
      <PublishedOutputCard sessionID="s1" output={output} before="42" />
    </I18nProvider>)
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    expect(await screen.findByRole("alert")).toHaveTextContent("The download failed.")
    expect(mocks.saveBlob).not.toHaveBeenCalled()
    const blob = new Blob(["x".repeat(output.byteLength)])
    mocks.download.mockResolvedValueOnce(blob)
    await userEvent.click(screen.getByRole("button", { name: "Download" }))
    await waitFor(() => expect(mocks.saveBlob).toHaveBeenCalledOnce())
    expect(mocks.saveBlob).toHaveBeenCalledWith(blob, "report.pdf")
  })

})
