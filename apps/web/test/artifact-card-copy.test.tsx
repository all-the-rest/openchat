import type { ArtifactResponse } from "@openchat/contracts"
import { render, screen, waitFor } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { beforeEach, describe, expect, it, vi } from "vitest"
import {
  ARTIFACT_CARD_COPY_MAX_SEAT,
  ARTIFACT_CARD_COPY_MIN_SEAT,
  ArtifactCard,
  artifactCardCopyMounts,
  artifactCardCopySeat,
} from "../src/artifacts/ArtifactCard"
import { formatArtifactDate, formatBytes } from "../src/artifacts/files"
import { translate } from "../src/i18n"
import { I18nProvider, useT } from "../src/i18n/provider"

// jsdom has no wasm: capture the strict island contract while the host's
// fallback copy, testids, aria and interactive controls stay in the DOM.
const seen = vi.hoisted(() => [] as Array<{
  island: string
  props: Record<string, unknown>
  className?: string
}>)
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({ island, props, className }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const last = seen[seen.length - 1]
    const json = JSON.stringify(props)
    if (!last || last.island !== island || JSON.stringify(last.props) !== json) {
      seen.push({ island, props, className })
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

const mocks = vi.hoisted(() => ({ artifactDownload: vi.fn() }))
vi.mock("../src/api/client", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../src/api/client")>()
  return { ...actual, api: mocks }
})

const ID = "a".repeat(64)
const ORIGIN = "https://artifacts.example.test"
const SIG = "s".repeat(43)

function artifact(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  return {
    id: ID,
    title: "Interest calculator",
    bytes: 2048,
    createdAt: "2026-11-18T12:00:00.000Z",
    url: `${ORIGIN}/a/${ID}?exp=1763488800&sig=${SIG}`,
    expiresAt: "2099-01-01T00:00:00.000Z",
    mime: "text/html",
    ...overrides,
  }
}

/** Exact host meta string: `t("artifacts.meta", {size, date})`. */
function metaFor(a: ArtifactResponse, locale: "en" | "de"): string {
  return translate(locale, "artifacts.meta", {
    size: formatBytes(a.bytes, locale),
    date: formatArtifactDate(a.createdAt, locale),
  })
}

function renderCard(node: ReactNode, locale: "en" | "de" = "en") {
  return render(
    <I18nProvider initialLocale={locale}>
      <MemoryRouter>{node}</MemoryRouter>
    </I18nProvider>,
  )
}

beforeEach(() => {
  seen.length = 0
  mocks.artifactDownload.mockReset()
  vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(() => {})
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    value: vi.fn(() => "blob:test-download"),
  })
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, value: vi.fn() })
})

describe("openchat-artifact-card-copy host contract (#165, #261)", () => {
  it("mirrors the Rust seat formula, ignoring title/kind length and capping at 200", () => {
    const shortMeta = "2 kB"
    expect(artifactCardCopySeat("Short", "PDF", shortMeta)).toBe(ARTIFACT_CARD_COPY_MIN_SEAT)
    expect(artifactCardCopySeat("S".repeat(4000), "Image", shortMeta)).toBe(ARTIFACT_CARD_COPY_MIN_SEAT)
    expect(artifactCardCopyMounts("S".repeat(4000), "Image", shortMeta)).toBe(true)

    // Real meta lengths vary by one code point between en date formats, so
    // derive the wrapped-line count (24-column meta) instead of fixing it.
    const enMeta = metaFor(artifact(), "en")
    const enLines = Math.max(1, Math.ceil([...enMeta].length / 24))
    expect(artifactCardCopySeat("Interest calculator", "App", enMeta)).toBe(20 + 8 + 17 * enLines)
    const deMeta = metaFor(artifact(), "de")
    const deLines = Math.max(1, Math.ceil([...deMeta].length / 24))
    expect(artifactCardCopySeat("Zinsrechner", "PDF", deMeta)).toBe(20 + 8 + 17 * deLines)

    // 10 lines = 240 chars → 198 pt (last island-mountable height).
    const maxLines = "W".repeat(240)
    expect(artifactCardCopySeat("Title", "File", maxLines)).toBe(198)
    expect(artifactCardCopyMounts("Title", "File", maxLines)).toBe(true)
    // 11 lines would be 215 pt > 200 pt cap: no island, host DOM instead.
    const aboveCap = "W".repeat(241)
    expect(artifactCardCopySeat("Title", "File", aboveCap)).toBe(ARTIFACT_CARD_COPY_MAX_SEAT)
    expect(artifactCardCopyMounts("Title", "File", aboveCap)).toBe(false)
  })

  it("passes strict host-resolved props and keeps figure, actions and banner host-side", async () => {
    const user = userEvent.setup()
    const a = artifact({ mime: "image/png" })
    renderCard(<ArtifactCard artifact={a} artifactOrigin={ORIGIN} />)

    const card = screen.getByTestId("artifact-image-card")
    const image = screen.getByTestId("artifact-image")
    const kind = screen.getByTestId("artifact-card-kind")
    const title = screen.getByText("Interest calculator", { selector: "h3" })
    const meta = metaFor(a, "en")
    const metaNode = screen.getByText(meta)
    const copyBox = title.parentElement!.parentElement!
    expect(copyBox).toHaveClass("relative", "min-h-[var(--artifact-card-copy-seat)]")
    expect(copyBox.getAttribute("style")).toContain("--artifact-card-copy-seat: 62px")
    expect(title).toHaveClass("card-title", "min-w-0", "flex-1", "truncate", "text-sm")
    expect(kind).toHaveClass("badge", "badge-outline", "badge-sm")
    expect(kind).toHaveTextContent("Image")
    expect(metaNode).toHaveClass("break-words", "text-xs", "text-muted")

    const overlay = copyBox.querySelector('[aria-hidden="true"]')
    expect(overlay).toHaveClass(
      "pointer-events-none", "absolute", "inset-x-0", "top-0",
      "h-[var(--artifact-card-copy-seat)]",
    )
    expect(overlay!.contains(image)).toBe(false)
    expect(overlay!.contains(screen.getByTestId("artifact-card-download"))).toBe(false)
    expect(overlay!.contains(screen.getByRole("link", { name: "Open Interest calculator" }))).toBe(false)
    expect(overlay?.querySelector('[data-rune-island="openchat-artifact-card-copy"]'))
      .toHaveClass("h-[var(--artifact-card-copy-seat)]", "w-full")
    expect(card.contains(image)).toBe(true)
    expect(image).toHaveAttribute("src", a.url)

    expect(seen).toEqual([{
      island: "openchat-artifact-card-copy",
      className: "h-[var(--artifact-card-copy-seat)] w-full",
      props: { titleText: a.title, kindText: "Image", metaText: meta, seat: 62 },
    }])
    expect(Object.keys(seen[0]!.props).sort()).toEqual(["kindText", "metaText", "seat", "titleText"])

    // Failed download banner is a sibling below the copy overlay.
    mocks.artifactDownload.mockRejectedValueOnce(new Error("down"))
    await user.click(screen.getByTestId("artifact-card-download"))
    const banner = await screen.findByText("The download failed. Try again.")
    expect(overlay!.contains(banner)).toBe(false)
    expect(screen.getByTestId("artifact-image")).toBeInTheDocument()
  })

  it("uses host-localized kind and meta strings in German and across all four kinds", () => {
    const image = artifact({ mime: "image/png" })
    const pdf = artifact({ id: "b".repeat(64), title: "Report", mime: "application/pdf" })
    const file = artifact({ id: "c".repeat(64), title: "Archive", mime: "application/zip" })

    const { unmount } = renderCard(
      <>
        <ArtifactCard artifact={image} artifactOrigin={ORIGIN} />
        <ArtifactCard artifact={pdf} artifactOrigin={ORIGIN} />
        <ArtifactCard artifact={file} artifactOrigin={ORIGIN} />
      </>,
      "de",
    )
    const kinds = screen.getAllByTestId("artifact-card-kind").map((el) => el.textContent)
    expect(kinds).toEqual(["Bild", "PDF", "Datei"])
    expect(seen.map((entry) => entry.props.kindText)).toEqual(["Bild", "PDF", "Datei"])
    expect(seen.map((entry) => entry.props.metaText)).toEqual([
      metaFor(image, "de"),
      metaFor(pdf, "de"),
      metaFor(file, "de"),
    ])
    for (const entry of seen) {
      expect(entry.island).toBe("openchat-artifact-card-copy")
      expect(entry.props.seat).toBe(45)
    }
    unmount()

    seen.length = 0
    renderCard(<ArtifactCard artifact={artifact({ mime: "text/html" })} />)
    expect(seen[0]?.props.kindText).toBe("App")
    expect(screen.getByTestId("artifact-file-card")).toBeInTheDocument()
  })

  it("shares the 262 pt seat bound across compact rail and wide viewer contexts", () => {
    const a = artifact()
    const onOpen = vi.fn()
    renderCard(
      <>
        <ArtifactCard artifact={a} artifactOrigin={ORIGIN} compact onOpen={onOpen} />
        <ArtifactCard artifact={{ ...a, id: "d".repeat(64) }} artifactOrigin={ORIGIN} />
      </>,
    )

    const boxes = screen.getAllByTestId("artifact-card-kind").map((el) => el.parentElement!.parentElement!)
    expect(boxes).toHaveLength(2)
    for (const box of boxes) {
      expect(box).toHaveClass("relative", "min-h-[var(--artifact-card-copy-seat)]")
      expect(box.getAttribute("style")).toContain("--artifact-card-copy-seat: 62px")
      expect(box.querySelector('[aria-hidden="true"]')).toHaveClass(
        "pointer-events-none", "absolute", "inset-x-0", "top-0",
        "h-[var(--artifact-card-copy-seat)]",
      )
    }
    expect(seen.every((entry) => entry.props.seat === 62)).toBe(true)
    expect(screen.queryByTestId("artifact-pdf-frame")).toBeNull()
    expect(screen.queryAllByTestId("rune-surface")).toHaveLength(2)
  })

  it("keeps host DOM without an island above the 200 pt meta cap", async () => {
    const user = userEvent.setup()
    const longMeta = "W".repeat(241)
    const a = artifact({
      title: "Very long metadata title",
      bytes: Number.NaN,
      createdAt: longMeta,
    })
    const expected = `${formatBytes(Number.NaN, "en")} · ${longMeta}`
    expect(expected.length).toBeGreaterThan(240)
    expect(artifactCardCopySeat(a.title, "File", expected)).toBe(ARTIFACT_CARD_COPY_MAX_SEAT)
    expect(artifactCardCopyMounts(a.title, "File", expected)).toBe(false)

    renderCard(<ArtifactCard artifact={a} />)
    expect(seen).toHaveLength(0)
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(screen.getByText("Very long metadata title")).toBeVisible()
    expect(screen.getByText(expected)).toHaveClass("break-words")
    const copyBox = screen.getByText("Very long metadata title").parentElement!.parentElement!
    expect(copyBox.getAttribute("style")).toContain("--artifact-card-copy-seat: 200px")
    expect(copyBox.querySelector('[aria-hidden="true"]')).toBeNull()

    mocks.artifactDownload.mockResolvedValueOnce(new Blob(["x"]))
    await user.click(screen.getByTestId("artifact-card-download"))
    await waitFor(() => expect(mocks.artifactDownload).toHaveBeenCalledWith(ID))
    expect(screen.getByTestId("artifact-card-download")).toBeInTheDocument()
  })

  it("keeps the useT hook available for host callers without adding strings", () => {
    function Probe() {
      const t = useT()
      return <span>{t("artifacts.kind.file")}</span>
    }
    renderCard(<Probe />)
    expect(screen.getByText("File")).toBeInTheDocument()
  })
})
