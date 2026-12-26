import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useState } from "react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  PENDING_SHARE_CHIP_BORDER,
  PENDING_SHARE_CHIP_INTERIOR,
  PENDING_SHARE_CHIP_SEAT,
  PendingShareFiles,
} from "../src/chat/PendingShareFiles"
import { formatChatFileSize } from "../src/chat/files"
import { I18nProvider } from "../src/i18n/provider"

const seen = vi.hoisted(() => [] as Array<{ island: string; props: Record<string, unknown> }>)

// jsdom has no wasm: record the strict island contract while the host keeps the
// visible/fallback chip text, badge classes, title and remove button.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    seen.push({ island, props })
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

const LONG_NAME =
  "a-very-long-shared-photo-from-the-phone-2026-12-26-with-a-long-name.png"

function compositeHex(foreground: string, background: string, opacity: number) {
  const channels = (hex: string) =>
    [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16))
  const foregroundChannels = channels(foreground)
  const backgroundChannels = channels(background)
  return `#${foregroundChannels
    .map((channel, index) =>
      Math.round(channel * opacity + backgroundChannels[index]! * (1 - opacity))
        .toString(16)
        .padStart(2, "0"),
    )
    .join("")}`
}

function relativeLuminance(hex: string) {
  const channels = [1, 3, 5].map((index) => Number.parseInt(hex.slice(index, index + 2), 16) / 255)
  const linear = channels.map((channel) =>
    channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4,
  )
  return 0.2126 * linear[0]! + 0.7152 * linear[1]! + 0.0722 * linear[2]!
}

function contrastRatio(foreground: string, background: string) {
  const foregroundLuminance = relativeLuminance(foreground)
  const backgroundLuminance = relativeLuminance(background)
  return (
    (Math.max(foregroundLuminance, backgroundLuminance) + 0.05) /
    (Math.min(foregroundLuminance, backgroundLuminance) + 0.05)
  )
}

function fixtures() {
  return [
    new File(["x".repeat(1536)], LONG_NAME, { type: "image/png" }),
    new File(["y".repeat(3)], "notes.txt", { type: "text/plain" }),
  ]
}

function Harness({
  locale,
  failed = ["notes.txt"],
}: {
  locale: "en" | "de"
  failed?: readonly string[]
}) {
  const [files, setFiles] = useState(fixtures)
  return (
    <I18nProvider initialLocale={locale}>
      <PendingShareFiles
        files={files}
        failed={failed}
        onRemove={(index) => setFiles((current) => current.filter((_, i) => i !== index))}
      />
    </I18nProvider>
  )
}

function renderChips(
  locale: "en" | "de",
  onRemove = vi.fn(),
  failed: readonly string[] = ["notes.txt"],
) {
  return render(
    <I18nProvider initialLocale={locale}>
      <PendingShareFiles files={fixtures()} failed={failed} onRemove={onRemove} />
    </I18nProvider>,
  )
}

/** Only the pending-share-chip islands, in chip order. */
function islandProps() {
  return seen
    .filter((entry) => entry.island === "openchat-pending-share-chip")
    .map((entry) => entry.props)
}

beforeEach(() => {
  seen.length = 0
})

describe("PendingShareFiles island host (#165, #261)", () => {
  it("passes strict per-chip props with host-resolved size, status and failed flag", () => {
    renderChips("en")

    expect(PENDING_SHARE_CHIP_SEAT).toBe(24)
    expect(PENDING_SHARE_CHIP_BORDER).toBe(1)
    expect(PENDING_SHARE_CHIP_INTERIOR).toBe(22)
    expect(PENDING_SHARE_CHIP_INTERIOR).toBe(
      PENDING_SHARE_CHIP_SEAT - 2 * PENDING_SHARE_CHIP_BORDER,
    )
    expect(islandProps()).toEqual([
      {
        nameText: LONG_NAME,
        sizeText: formatChatFileSize(1536, "en"),
        statusText: "Waits for send",
        failed: false,
        seat: 24,
      },
      {
        nameText: "notes.txt",
        sizeText: formatChatFileSize(3, "en"),
        statusText: "Upload failed.",
        failed: true,
        seat: 24,
      },
    ])
    for (const props of islandProps()) {
      expect(Object.keys(props).sort()).toEqual([
        "failed",
        "nameText",
        "seat",
        "sizeText",
        "statusText",
      ])
    }
  })

  it("keeps host li/badge/testids/title/remove button outside the text-only overlay", () => {
    renderChips("en")

    const chips = screen.getAllByTestId("pending-share-file")
    const pending = chips[0]!
    const failed = chips[1]!
    expect(pending).toHaveAttribute("data-status", "pending")
    expect(pending).toHaveClass("badge", "gap-1.5", "py-1", "badge-ghost")
    expect(failed).toHaveAttribute("data-status", "error")
    expect(failed).toHaveClass("badge", "gap-1.5", "py-1", "badge-error")

    const longName = within(pending).getByTestId("pending-share-file-name")
    expect(longName).toHaveTextContent(LONG_NAME)
    expect(longName).toHaveAttribute("title", LONG_NAME)
    expect(longName).toHaveClass("max-w-48", "truncate")

    const row = longName.parentElement!
    expect(row.tagName).toBe("SPAN")
    expect(row).toHaveClass(
      "relative",
      "inline-flex",
      "h-[var(--pending-share-chip-seat)]",
      "items-center",
      "gap-1.5",
    )
    expect(row.getAttribute("style")).toContain("--pending-share-chip-seat: 24px")
    expect(row).toHaveTextContent(formatChatFileSize(1536, "en"))
    expect(row).toHaveTextContent("Waits for send")

    const overlay = row.querySelector('[aria-hidden="true"]')!
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-px", "block")
    expect(overlay.querySelector('[data-rune-island="openchat-pending-share-chip"]'))
      .toHaveClass("h-full", "w-full")

    const pendingSize = within(pending).getByText(formatChatFileSize(1536, "en"))
    const pendingStatus = within(pending).getByText("Waits for send")
    const failedSize = within(failed).getByText(formatChatFileSize(3, "en"))
    const failedStatus = within(failed).getByText("Upload failed.")
    expect(pendingSize).toHaveClass("text-xs", "opacity-70")
    expect(pendingStatus).toHaveClass("text-xs")
    expect(pendingStatus).not.toHaveClass("opacity-70")
    expect(failedSize).toHaveClass("text-xs")
    expect(failedSize).not.toHaveClass("opacity-70")
    expect(failedStatus).toHaveClass("text-xs")
    expect(failedStatus).not.toHaveClass("opacity-70")

    const remove = screen.getAllByTestId("pending-share-file-remove")[0]!
    expect(remove).toHaveAttribute("aria-label", `Remove shared file ${LONG_NAME}`)
    expect(remove).toHaveClass("btn", "btn-ghost", "btn-xs", "px-1")
    expect(overlay.contains(remove)).toBe(false)
    expect(row.contains(remove)).toBe(false)
  })

  it("keeps host size fallback inks AA against both badge fills", () => {
    // These are the current styles.css --color-base-content, --color-error,
    // and --color-error-content values for openchat and openchat-light.
    const hostFallbacks = [
      { fill: "#1b1b1b", ink: "#ededed", opacity: 0.7 },
      { fill: "#ffffff", ink: "#0d0d0d", opacity: 0.7 },
      { fill: "#f85149", ink: "#0b0d11", opacity: 1 },
      { fill: "#c22b22", ink: "#ffffff", opacity: 1 },
    ]
    for (const { fill, ink, opacity } of hostFallbacks) {
      expect(contrastRatio(compositeHex(ink, fill, opacity), fill)).toBeGreaterThanOrEqual(4.5)
    }
  })

  it("still removes a chip through the host button without an island event", async () => {
    const user = userEvent.setup()
    render(<Harness locale="en" failed={[LONG_NAME]} />)

    expect(islandProps().map((props) => props.failed)).toEqual([true, false])
    seen.length = 0
    await user.click(screen.getAllByTestId("pending-share-file-remove")[1]!)
    expect(screen.getAllByTestId("pending-share-file")).toHaveLength(1)
    expect(screen.getByTestId("pending-share-file-name")).toHaveTextContent(LONG_NAME)
    expect(islandProps()).toEqual([
      {
        nameText: LONG_NAME,
        sizeText: formatChatFileSize(1536, "en"),
        statusText: "Upload failed.",
        failed: true,
        seat: 24,
      },
    ])
  })

  it("passes localized German size, status and remove label to the island", () => {
    renderChips("de")

    expect(islandProps()).toEqual([
      {
        nameText: LONG_NAME,
        sizeText: formatChatFileSize(1536, "de"),
        statusText: "Wartet auf Senden",
        failed: false,
        seat: 24,
      },
      {
        nameText: "notes.txt",
        sizeText: formatChatFileSize(3, "de"),
        statusText: "Hochladen fehlgeschlagen.",
        failed: true,
        seat: 24,
      },
    ])
    expect(screen.getAllByTestId("pending-share-file-name")[0]).toHaveTextContent(LONG_NAME)
    expect(screen.getAllByTestId("pending-share-file-remove")[1]).toHaveAttribute(
      "aria-label",
      "Geteilte Datei notes.txt entfernen",
    )
  })
})
