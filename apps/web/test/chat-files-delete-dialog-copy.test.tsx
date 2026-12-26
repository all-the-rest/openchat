import type { ChatFileInfo, ChatFilesResponse } from "@openchat/contracts"
import { act, render, screen, waitFor, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ChatFilesContent, chatFilesDeleteDialogCopySeat } from "../src/chat/ChatFiles"
import { useChatFiles } from "../src/chat/useChatFiles"
import { translate } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"

// jsdom has no wasm: record the island contract while the React h3/p and the
// whole native alertdialog keep the accessible copy and interactive controls.
// Rust tests cover the visuals, AA inks and a11y hiding.
const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const entry = { island, props }
    if (!seen.some((current) => JSON.stringify(current) === JSON.stringify(entry))) {
      seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        className={className}
      />
    )
  },
}))

const mocks = vi.hoisted(() => ({
  chatFiles: vi.fn(),
  deleteChatFile: vi.fn(),
  chatFileDownloadUrl: vi.fn(
    (sessionID: string, name: string) =>
      `/api/sessions/${sessionID}/files/${encodeURIComponent(name)}`,
  ),
}))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

const SESSION = "ses_files"
const NAME = "a".repeat(20)
const LONG_ASCII = "X".repeat(400)
const LONG_CJK = "界".repeat(400)
const LONG_EMOJI = "🙂".repeat(400)

const EN_TITLE = translate("en", "files.deleteTitle")
const EN_BODY = (name: string) => translate("en", "files.deleteBody", { name })
const DE_TITLE = translate("de", "files.deleteTitle")
const DE_BODY = (name: string) => translate("de", "files.deleteBody", { name })

function file(overrides: Partial<ChatFileInfo> = {}): ChatFileInfo {
  return {
    name: "quarterly.docx",
    displayName: "quarterly.docx",
    size: 1536,
    mtime: "2026-11-18T12:00:00.000Z",
    mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    origin: "upload",
    sha256: "a".repeat(64),
    ...overrides,
  }
}

function response(overrides: Partial<ChatFilesResponse> = {}): ChatFilesResponse {
  return {
    files: [file()],
    quota: { usedBytes: 1536, quotaBytes: 4096, totalUsedBytes: 1536, totalQuotaBytes: 1_000_000 },
    ...overrides,
  }
}

function FilesHarness() {
  const files = useChatFiles(SESSION)
  if (files.status !== "ready" || !files.data || files.loadedSession !== SESSION) return null
  return <ChatFilesContent sessionID={SESSION} files={files} />
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="locale-en" onClick={() => setLocale("en")}>
      en
    </button>
  )
}

function renderFiles(locale: "en" | "de" = "en", withSwitch = false) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <FilesHarness />
    </I18nProvider>,
  )
}

async function openDelete(displayName = "quarterly.docx", locale: "en" | "de" = "en") {
  const label = locale === "de"
    ? translate("de", "files.deleteLabel", { name: displayName })
    : translate("en", "files.deleteLabel", { name: displayName })
  const invoker = await screen.findByRole("button", { name: label })
  await userEvent.setup().click(invoker)
  return { invoker, dialog: screen.getByRole("alertdialog") }
}

beforeEach(() => {
  seen.length = 0
  mocks.chatFiles.mockReset()
  mocks.deleteChatFile.mockReset()
  mocks.chatFileDownloadUrl.mockClear()
  mocks.chatFiles.mockResolvedValue(response())
})

describe("chat files delete dialog copy island (#165, #261)", () => {
  it("computes exact host seats from catalog strings, floor and cap", () => {
    // Interpolate a 20-char file name into the real catalog strings.
    expect([...EN_TITLE].length).toBe(17)
    expect([...EN_BODY(NAME)].length).toBe(75)
    expect([...DE_TITLE].length).toBe(20)
    expect([...DE_BODY(NAME)].length).toBe(91)
    // 245 pt narrow modal-box column: 16 title columns (15.3 pt/col), 26 pt
    // title line, mt-2 (8 pt), 18 body columns (13.6 pt/col), 20 pt body line.
    expect(Math.ceil([...EN_TITLE].length / 16)).toBe(2)
    expect(Math.ceil([...EN_BODY(NAME)].length / 18)).toBe(5)
    expect(Math.ceil([...DE_TITLE].length / 16)).toBe(2)
    expect(Math.ceil([...DE_BODY(NAME)].length / 18)).toBe(6)
    expect(26 * 2 + 8 + 20 * 5).toBe(160)
    expect(26 * 2 + 8 + 20 * 6).toBe(180)
    expect(chatFilesDeleteDialogCopySeat(EN_TITLE, EN_BODY(NAME))).toBe(160)
    expect(chatFilesDeleteDialogCopySeat(DE_TITLE, DE_BODY(NAME))).toBe(180)
    // Formula minimum 26 + 8 + 20 = 54, floored at the 58 pt minimum seat.
    expect(chatFilesDeleteDialogCopySeat("x", "y")).toBe(58)
    expect(chatFilesDeleteDialogCopySeat("", "")).toBe(58)
    // Exact 320 pt cap boundary (2 title lines + 13 body lines) and next line.
    expect(chatFilesDeleteDialogCopySeat("x".repeat(32), "x".repeat(18 * 13))).toBe(320)
    expect(chatFilesDeleteDialogCopySeat("x".repeat(32), "x".repeat(18 * 14))).toBeNull()
    expect(chatFilesDeleteDialogCopySeat(EN_TITLE, "x".repeat(18 * 12))).toBe(300)
    expect(chatFilesDeleteDialogCopySeat(EN_TITLE, "x".repeat(18 * 13))).toBe(320)
    expect(chatFilesDeleteDialogCopySeat(EN_TITLE, "x".repeat(18 * 14))).toBeNull()
    expect(chatFilesDeleteDialogCopySeat(EN_TITLE, EN_BODY(LONG_ASCII))).toBeNull()
    expect(chatFilesDeleteDialogCopySeat(DE_TITLE, DE_BODY(LONG_CJK))).toBeNull()
    expect(chatFilesDeleteDialogCopySeat(EN_TITLE, EN_BODY(LONG_EMOJI))).toBeNull()
  })

  it("passes strict title/body/seat props while keeping the host dialog and controls", async () => {
    mocks.chatFiles.mockResolvedValue(response({ files: [file({ displayName: NAME })] }))
    renderFiles("en")
    const user = userEvent.setup()
    const { invoker, dialog } = await openDelete(NAME)

    expect(dialog).toHaveAttribute("role", "alertdialog")
    expect(dialog).toHaveAttribute("aria-modal", "true")
    expect(dialog).toHaveAttribute("aria-labelledby", "chat-file-delete-title")
    expect(dialog).toHaveAttribute("aria-describedby", "chat-file-delete-body")
    expect(dialog).toHaveClass("modal", "modal-open", "outline-none")
    const box = dialog.firstElementChild!
    expect(box).toHaveClass("modal-box", "max-w-sm")

    const heading = screen.getByRole("heading", { name: EN_TITLE, level: 3 })
    expect(heading).toHaveAttribute("id", "chat-file-delete-title")
    expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
    const body = screen.getByText(EN_BODY(NAME))
    expect(body.tagName).toBe("P")
    expect(body).toHaveAttribute("id", "chat-file-delete-body")
    expect(body).toHaveClass("mt-2", "break-words", "text-sm", "text-muted")
    expect(document.getElementById("chat-file-delete-body")).toBe(body)

    // Only h3 + p sit inside the relative seated overlay; modal-action and
    // its buttons stay React/DOM outside it and reachable.
    const copy = heading.parentElement!
    expect(copy).toHaveClass("relative")
    expect((copy as HTMLElement).style.height).toBe("160px")
    expect(copy.contains(body)).toBe(true)
    const surfaceWrap = copy.querySelector('[aria-hidden="true"]')
    expect(surfaceWrap).toHaveClass("pointer-events-none", "absolute", "inset-0")
    expect(surfaceWrap?.querySelector('[data-rune-island="openchat-chat-files-delete-dialog-copy"]'))
      .toHaveClass("h-full", "w-full")

    const cancel = within(dialog).getByRole("button", { name: "Cancel" })
    const confirm = within(dialog).getByRole("button", { name: "Delete file" })
    const action = cancel.parentElement!
    expect(action).toHaveClass("modal-action")
    expect(copy.contains(action)).toBe(false)
    expect(copy.contains(cancel)).toBe(false)
    expect(copy.contains(confirm)).toBe(false)
    expect(cancel).toHaveFocus()

    expect(seen).toEqual([{
      island: "openchat-chat-files-delete-dialog-copy",
      props: { titleText: EN_TITLE, bodyText: EN_BODY(NAME), seat: 160 },
    }])

    mocks.deleteChatFile.mockResolvedValue(undefined)
    await user.click(confirm)
    expect(mocks.deleteChatFile).toHaveBeenCalledWith(SESSION, "quarterly.docx")
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull())

    // Re-open and cancel via Escape: invoker focus is restored host-side.
    await user.click(invoker)
    expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus()
    await user.keyboard("{Escape}")
    expect(screen.queryByRole("alertdialog")).toBeNull()
    expect(document.activeElement).toBe(invoker)
  })

  it("passes German props and updates them on a locale switch outside the overlay", async () => {
    mocks.chatFiles.mockResolvedValue(response({ files: [file({ displayName: NAME })] }))
    renderFiles("de", true)
    const user = userEvent.setup()
    const { dialog } = await openDelete(NAME, "de")

    expect(screen.getByRole("heading", { name: DE_TITLE, level: 3 }))
      .toHaveAttribute("id", "chat-file-delete-title")
    expect(screen.getByText(DE_BODY(NAME))).toBeInTheDocument()
    const heading = screen.getByRole("heading", { name: DE_TITLE, level: 3 })
    expect((heading.parentElement as HTMLElement).style.height).toBe("180px")
    expect(seen).toEqual([{
      island: "openchat-chat-files-delete-dialog-copy",
      props: { titleText: DE_TITLE, bodyText: DE_BODY(NAME), seat: 180 },
    }])

    await user.click(screen.getByTestId("locale-en"))
    expect(screen.getByRole("heading", { name: EN_TITLE, level: 3 })).toBeInTheDocument()
    expect(screen.getByText(EN_BODY(NAME))).toBeInTheDocument()
    expect(seen).toContainEqual({
      island: "openchat-chat-files-delete-dialog-copy",
      props: { titleText: EN_TITLE, bodyText: EN_BODY(NAME), seat: 160 },
    })
    expect(dialog).toBeInTheDocument()
    expect(within(dialog).getByRole("button", { name: "Cancel" })).toBeInTheDocument()
    expect(heading.parentElement!.contains(screen.getByTestId("files-quota"))).toBe(false)
  })

  it("keeps long-name and over-cap copy in visible host DOM without mounting the island", async () => {
    for (const name of [LONG_ASCII, LONG_CJK, LONG_EMOJI]) {
      const body = EN_BODY(name)
      expect(chatFilesDeleteDialogCopySeat(EN_TITLE, body)).toBeNull()
      mocks.chatFiles.mockResolvedValue(response({ files: [file({ displayName: name })] }))
      const { unmount } = renderFiles("en")
      const user = userEvent.setup()
      const { invoker, dialog } = await openDelete(name)
      const heading = screen.getByRole("heading", { name: EN_TITLE, level: 3 })
      const paragraph = screen.getByText(body)
      const copy = heading.parentElement!

      expect(paragraph.tagName).toBe("P")
      expect(copy).not.toHaveClass("relative")
      expect((copy as HTMLElement).style.height).toBe("")
      expect(heading).toHaveClass("break-words", "text-base", "font-semibold")
      expect(paragraph).toHaveClass("mt-2", "break-words", "text-sm", "text-muted")
      expect(document.getElementById("chat-file-delete-body")).toBe(paragraph)
      expect(dialog.querySelector('[data-rune-island="openchat-chat-files-delete-dialog-copy"]'))
        .toBeNull()
      expect(seen).toEqual([])
      expect(within(dialog).getByRole("button", { name: "Cancel" })).toHaveFocus()

      await user.keyboard("{Escape}")
      expect(screen.queryByRole("alertdialog")).toBeNull()
      expect(document.activeElement).toBe(invoker)
      unmount()
    }
  })

  it("keeps the Tab cycle, disabled-button focus park and error banner host-only", async () => {
    let reject!: (error: Error) => void
    mocks.deleteChatFile.mockImplementation(
      () => new Promise<void>((_resolve, rejectFn) => { reject = rejectFn }),
    )
    renderFiles("en")
    const user = userEvent.setup()
    const { dialog } = await openDelete()
    const cancel = within(dialog).getByRole("button", { name: "Cancel" })
    const confirm = within(dialog).getByRole("button", { name: "Delete file" })

    expect(cancel).toHaveFocus()
    await user.tab()
    expect(confirm).toHaveFocus()
    await user.tab()
    expect(cancel).toHaveFocus()
    await user.tab({ shift: true })
    expect(confirm).toHaveFocus()

    await user.click(confirm)
    expect(dialog).toHaveFocus()
    await user.tab()
    expect(dialog).toHaveFocus()

    await act(async () => reject(new Error("offline")))
    expect(await screen.findByText("The file could not be deleted.")).toBeInTheDocument()
    expect(dialog.contains(screen.getByRole("alert"))).toBe(false)
    expect(dialog.contains(screen.getByTestId("files-quota"))).toBe(false)
    expect(dialog.contains(screen.getByTestId("chat-file"))).toBe(false)
    expect(dialog.querySelector('[data-rune-island="openchat-chat-files-delete-dialog-copy"]'))
      .toBeInTheDocument()
  })
})
