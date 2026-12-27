import type { ChatFileInfo } from "@openchat/contracts"
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ApiError } from "../src/api/client"
import { Composer } from "../src/chat/Composer"
import { I18nProvider } from "../src/i18n/provider"

const mocks = vi.hoisted(() => ({ uploadChatFile: vi.fn() }))

vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: { ...actual.api, uploadChatFile: mocks.uploadChatFile } }
})

/** What the attachment strip island was last given, and its change handler. */
interface ChipItem {
  id: number
  name: string
  sizeText: string
  status: string
  uploadingText?: string
  errorText?: string
  removeLabel: string
}

interface ChipProps {
  label: string
  items: ChipItem[]
  touch: boolean
}

const rune = vi.hoisted(() => ({
  seen: [] as Array<{ island: string; props: Record<string, unknown>; className?: string }>,
  onChange: undefined as ((detail: unknown) => void) | undefined,
}))

// jsdom never reports a coarse pointer: the test flips it to reach the branch.
const media = vi.hoisted(() => ({ coarse: false }))
vi.mock("../src/lib/useMediaQuery", () => ({ useMediaQuery: () => media.coarse }))

// jsdom has no wasm: stand in for the island host and record what it is given.
// The Rune side reads these props in `apps/web-rune/src/attachment_chips.rs`;
// its rendering is covered by the Rust tests, the browser mirror by the e2e specs.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    onChange,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    onChange?: (detail: unknown) => void
    className?: string
  }) => {
    rune.seen.push({ island, props, className })
    rune.onChange = onChange
    return <div data-testid="rune-surface" data-rune-island={island} />
  },
}))

function chips(): ChipProps {
  const entry = rune.seen.at(-1)
  expect(entry?.island).toBe("openchat-attachment-chips")
  return entry?.props as unknown as ChipProps
}

function chip(id: number): ChipItem | undefined {
  return chips().items.find((item) => item.id === id)
}

const SESSION = "ses_upload"
const stored: ChatFileInfo = {
  name: "report.pdf",
  displayName: "report.pdf",
  size: 11,
  mtime: "2026-11-18T12:00:00.000Z",
  mime: "application/pdf",
  origin: "upload",
  sha256: "a".repeat(64),
}

function pdfFile(name = "report.pdf"): File {
  return new File(["%PDF-1.7\n"], name, { type: "application/pdf" })
}

function renderComposer(
  onSend = vi.fn(async (_text: string) => undefined),
  onUploaded = vi.fn(),
  locale: "en" | "de" = "en",
) {
  render(
    <I18nProvider initialLocale={locale}>
      <Composer
        onSend={onSend}
        onStop={vi.fn()}
        running={false}
        sessionID={SESSION}
        dictation={null}
        onAttachmentsChanged={onUploaded}
      />
    </I18nProvider>,
  )
  return { onSend, onUploaded }
}

function pick(file: File) {
  fireEvent.change(screen.getByTestId("attachment-input"), { target: { files: [file] } })
}

beforeEach(() => {
  mocks.uploadChatFile.mockReset()
  mocks.uploadChatFile.mockResolvedValue(stored)
  rune.seen.length = 0
  rune.onChange = undefined
  media.coarse = false
})

describe("composer attachments", () => {
  it("uploads a picked file immediately and hands the island a ready chip", async () => {
    renderComposer()
    pick(pdfFile())

    await waitFor(() => expect(chips().items).toHaveLength(1))
    await waitFor(() => expect(chip(1)?.status).toBe("ready"))
    expect(chips().label).toBe("Attachments")
    // jsdom has no coarse pointer: the remove target stays compact, and the
    // seat is exactly one 32px chip row.
    expect(chips().touch).toBe(false)
    expect(rune.seen.at(-1)?.className).toContain("h-8")
    expect(chip(1)).toMatchObject({
      id: 1,
      name: "report.pdf",
      sizeText: "9B",
      status: "ready",
      removeLabel: "Remove report.pdf",
    })
    expect(chip(1)?.uploadingText).toBeUndefined()
    expect(chip(1)?.errorText).toBeUndefined()
    expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File))
  })

  it("appends the reference block to the prompt text on send", async () => {
    const { onSend } = renderComposer()
    pick(pdfFile())
    await waitFor(() => expect(chip(1)?.status).toBe("ready"))
    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "Summarize this")

    await user.click(screen.getByTestId("send"))

    await waitFor(() =>
      expect(onSend).toHaveBeenCalledWith(
        "Summarize this\n\nAttached files:\n- report.pdf (/workspace/chats/ses_upload/files/report.pdf)",
      ),
    )
    expect(document.querySelector('[data-rune-island="openchat-attachment-chips"]')).toBeNull()
  })

  it("C2: keeps a chip added during the send flight and clears only the sent chip", async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const onSend = vi.fn(async (_text: string): Promise<undefined> => {
      await gate
      return undefined
    })
    mocks.uploadChatFile.mockImplementation(async (_session: string, name: string) => ({
      ...stored,
      name,
      displayName: name,
    }))
    renderComposer(onSend)
    pick(pdfFile())
    await waitFor(() => expect(chip(1)?.status).toBe("ready"))

    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "first")
    await user.click(screen.getByTestId("send"))
    await waitFor(() => expect(onSend).toHaveBeenCalledTimes(1))

    // Added after the submit snapshot: must survive the settle sweep.
    pick(pdfFile("second.pdf"))
    await waitFor(() => expect(chips().items).toHaveLength(2))
    await waitFor(() => expect(chip(2)?.status).toBe("ready"))

    await act(async () => {
      release()
    })

    await waitFor(() => expect(chips().items).toHaveLength(1))
    expect(chips().items[0]?.name).toBe("second.pdf")
    expect((screen.getByTestId("composer") as HTMLTextAreaElement).value).toBe("")
  })

  it("disables send while an upload runs and re-enables it when the chip is ready", async () => {
    let release!: (file: ChatFileInfo) => void
    mocks.uploadChatFile.mockReturnValue(new Promise<ChatFileInfo>((resolve) => (release = resolve)))
    renderComposer()
    const user = userEvent.setup()
    await user.type(screen.getByTestId("composer"), "hello")
    expect(screen.getByTestId("send")).toBeEnabled()

    pick(pdfFile())
    expect(chip(1)).toMatchObject({ status: "uploading", uploadingText: "Uploading…" })
    expect(screen.getByTestId("send")).toBeDisabled()

    release(stored)
    await waitFor(() => expect(screen.getByTestId("send")).toBeEnabled())
    expect(chip(1)?.status).toBe("ready")
  })

  it("keeps a rejected chip with an i18n error and lets the owner remove it", async () => {
    mocks.uploadChatFile.mockRejectedValue(
      new ApiError(415, "refused", "unsupported_media_type"),
    )
    renderComposer()
    pick(pdfFile())

    await waitFor(() =>
      expect(chip(1)).toMatchObject({
        status: "error",
        errorText: "This file type is not allowed.",
      }),
    )
    expect(chip(1)?.uploadingText).toBeUndefined()

    act(() => rune.onChange?.({ action: "remove", payload: { id: 1 } }))
    expect(document.querySelector('[data-rune-island="openchat-attachment-chips"]')).toBeNull()
  })

  it("grows the seat and the remove target on a coarse pointer", async () => {
    media.coarse = true
    renderComposer()
    pick(pdfFile())

    await waitFor(() => expect(chip(1)?.status).toBe("ready"))
    expect(chips().touch).toBe(true)
    expect(rune.seen.at(-1)?.className).toContain("h-[52px]")
  })

  it("ignores a change detail that is not a remove intent", async () => {
    renderComposer()
    pick(pdfFile())
    await waitFor(() => expect(chip(1)?.status).toBe("ready"))

    act(() => rune.onChange?.({ action: "open", payload: { id: 1 } }))
    act(() => rune.onChange?.({ action: "remove", payload: { id: "1" } }))
    expect(chip(1)).toBeDefined()
  })

  it("accepts a file dropped on the composer", async () => {
    renderComposer()
    fireEvent.drop(screen.getByTestId("composer-dropzone"), {
      dataTransfer: { files: [pdfFile()] },
    })

    await waitFor(() =>
      expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File)),
    )
  })

  it("accepts a file pasted from the clipboard", async () => {
    renderComposer()
    const file = pdfFile()
    fireEvent.paste(screen.getByTestId("composer"), {
      clipboardData: {
        items: [{ kind: "file", getAsFile: () => file }],
      },
    })

    await waitFor(() =>
      expect(mocks.uploadChatFile).toHaveBeenCalledWith(SESSION, "report.pdf", expect.any(File)),
    )
  })

  it("refreshes the file list after a successful upload", async () => {
    const { onUploaded } = renderComposer()
    pick(pdfFile())

    await waitFor(() => expect(onUploaded).toHaveBeenCalledTimes(1))
  })

  it("uses the German catalogue for chip text", async () => {
    mocks.uploadChatFile.mockRejectedValue(new ApiError(415, "refused", "payload_too_large"))
    renderComposer(undefined, undefined, "de")
    pick(pdfFile())

    await waitFor(() =>
      expect(chip(1)).toMatchObject({
        status: "error",
        errorText: "Diese Datei ist zu groß.",
        sizeText: "9 B",
        removeLabel: "report.pdf entfernen",
      }),
    )
    expect(chips().label).toBe("Anhänge")
  })
})
