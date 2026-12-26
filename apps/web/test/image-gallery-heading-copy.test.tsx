import { render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { useRef } from "react"
import type { ReactNode } from "react"
import { MemoryRouter } from "react-router-dom"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import type { ArtifactResponse } from "@openchat/contracts"
import {
  IMAGE_GALLERY_HEADING_COPY_MAX_SEAT,
  IMAGE_GALLERY_HEADING_COPY_MIN_SEAT,
  ImageGallery,
  imageGalleryHeadingCopySeat,
} from "../src/artifacts/ImageGallery"
import { IMAGES_FOCUS_KEY, LIBRARY_FOCUS_KEY } from "../src/artifacts/scrollRestore"
import { getI18n } from "../src/i18n"
import { I18nProvider, useI18n } from "../src/i18n/provider"

const harness = vi.hoisted(() => ({
  seen: [] as Array<{ instance: number; island: string; props: Record<string, unknown> }>,
  nextInstance: 0,
}))

// jsdom has no wasm: record the strict island contract and track the mounted
// RuneSurface instance while the host DOM keeps the accessible copy/controls.
// Rust tests cover visuals, AA inks and a11y hiding.
vi.mock("../src/rune/RuneSurface", () => ({
  RuneSurface: ({
    island,
    props,
    className,
  }: {
    island: string
    props: Record<string, unknown>
    className?: string
  }) => {
    const instance = useRef<number | null>(null)
    if (instance.current === null) instance.current = ++harness.nextInstance
    const entry = { instance: instance.current, island, props }
    const previous = harness.seen.find((seen) => seen.instance === instance.current)
    if (!previous || JSON.stringify(previous.props) !== JSON.stringify(props)) {
      harness.seen.push(entry)
    }
    return (
      <div
        data-testid="rune-surface"
        data-rune-island={island}
        data-rune-status="ready"
        data-rune-instance={instance.current}
        className={className}
      />
    )
  },
}))

const ISLAND = "openchat-image-gallery-heading-copy"
const ID = "a".repeat(64)
const ORIGIN = "https://artifacts.example.test"
const SIG = "s".repeat(43)

const EN = { heading: "Image gallery", seat: 20 }
const DE = { heading: "Bildergalerie", seat: 20 }

function artifact(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  return {
    id: ID,
    title: "Quarterly chart",
    bytes: 2048,
    createdAt: "2026-11-18T12:00:00.000Z",
    url: `${ORIGIN}/a/${ID}?exp=1763488800&sig=${SIG}`,
    expiresAt: "2026-11-18T13:00:00.000Z",
    mime: "image/png",
    ...overrides,
  }
}

function LocaleSwitch() {
  const { setLocale } = useI18n()
  return (
    <button type="button" data-testid="switch-locale" onClick={() => setLocale("de")}>
      de
    </button>
  )
}

function renderGallery(locale: "en" | "de" = "en", withSwitch = false, props: {
  showHeading?: boolean
  viewerReturnTo?: "/library" | "/images"
  artifacts?: ArtifactResponse[]
} = {}) {
  return render(
    <I18nProvider initialLocale={locale}>
      {withSwitch ? <LocaleSwitch /> : null}
      <MemoryRouter>
        <ImageGallery
          artifacts={props.artifacts ?? [artifact()]}
          artifactOrigin={ORIGIN}
          showHeading={props.showHeading}
          viewerReturnTo={props.viewerReturnTo}
        />
      </MemoryRouter>
    </I18nProvider>,
  )
}

function copyIslands() {
  return harness.seen.filter((entry) => entry.island === ISLAND)
}

function headingWrapper(heading: string) {
  const headingEl = screen.getByRole("heading", { name: heading, level: 2 })
  return { headingEl, wrapper: headingEl.parentElement as HTMLElement }
}

function copyOverlay(heading: string) {
  return headingWrapper(heading).wrapper.querySelector('[aria-hidden="true"]')
}

beforeEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
  harness.seen.length = 0
  harness.nextInstance = 0
})

afterEach(() => {
  window.localStorage.clear()
  window.sessionStorage.clear()
})

describe("image gallery heading copy island (#165, #261)", () => {
  it("computes exact host seats for en/de, the floor and the cap", () => {
    // 20*lines over 20 conservative code-point columns.
    expect([...EN.heading].length).toBe(13)
    expect([...DE.heading].length).toBe(13)
    expect(imageGalleryHeadingCopySeat(EN.heading)).toBe(EN.seat)
    expect(imageGalleryHeadingCopySeat(DE.heading)).toBe(DE.seat)
    // Formula minimum = 20 pt, equal to the defensive floor.
    expect(IMAGE_GALLERY_HEADING_COPY_MIN_SEAT).toBe(20)
    expect(imageGalleryHeadingCopySeat("x")).toBe(20)
    expect(imageGalleryHeadingCopySeat("")).toBe(20)
    expect(imageGalleryHeadingCopySeat("x".repeat(20 * 6))).toBe(120)
    expect(imageGalleryHeadingCopySeat("x".repeat(20 * 7))).toBeNull()
    expect(IMAGE_GALLERY_HEADING_COPY_MAX_SEAT).toBe(120)
    expect(imageGalleryHeadingCopySeat("界".repeat(400))).toBeNull()
    expect(imageGalleryHeadingCopySeat("🙂".repeat(400))).toBeNull()
  })

  it("passes strict en props and keeps the host section, thumbnail link and opener tracking", async () => {
    const user = userEvent.setup()
    renderGallery("en")

    const section = screen.getByTestId("artifact-gallery")
    const { headingEl, wrapper } = headingWrapper(EN.heading)
    expect(section.tagName).toBe("SECTION")
    expect(headingEl).toHaveClass("text-sm", "font-semibold", "break-words")
    expect(wrapper).toHaveClass("relative", "mb-2", "min-h-[var(--image-gallery-heading-copy-seat)]")
    expect(wrapper.style.getPropertyValue("--image-gallery-heading-copy-seat")).toBe(`${EN.seat}px`)

    const overlay = copyOverlay(EN.heading)
    expect(overlay).toHaveClass("pointer-events-none", "absolute", "inset-x-0", "top-0")
    expect(overlay).toHaveClass("h-[var(--image-gallery-heading-copy-seat)]")
    expect(overlay?.querySelector(`[data-rune-island="${ISLAND}"]`))
      .toHaveClass("h-[var(--image-gallery-heading-copy-seat)]", "w-full")

    const list = within(section).getByRole("list")
    expect(list).toHaveClass("grid", "grid-cols-2", "gap-2")
    const link = screen.getByRole("link", { name: "Open Quarterly chart" })
    expect(link).toHaveAttribute("href", `/artifacts/${ID}`)
    expect(link).toHaveAttribute("data-testid", "artifact-gallery-item")
    expect(link).toHaveAttribute("data-focus-artifact", ID)
    const image = screen.getByTestId("artifact-gallery-image")
    expect(image).toHaveAttribute("src", artifact().url)
    expect(image).toHaveAttribute("alt", "Quarterly chart")
    expect(image).toHaveAttribute("referrerPolicy", "no-referrer")
    expect(image.className).toContain("aspect-[4/3]")
    expect(wrapper.contains(link)).toBe(false)
    expect(overlay!.contains(link)).toBe(false)

    expect(copyIslands()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { headingText: EN.heading, seat: EN.seat },
    }])

    await user.click(link)
    expect(window.sessionStorage.getItem(LIBRARY_FOCUS_KEY)).toBe(ID)
    expect(window.sessionStorage.getItem(IMAGES_FOCUS_KEY)).toBeNull()
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
  })

  it("passes German props with the exact 20 pt seat and updates on a locale switch", async () => {
    const user = userEvent.setup()
    renderGallery("en", true)
    expect(copyIslands().at(-1)?.props).toEqual({
      headingText: EN.heading,
      seat: EN.seat,
    })
    await user.click(screen.getByTestId("switch-locale"))
    expect(screen.getByTestId("rune-surface")).toHaveAttribute("data-rune-instance", "1")
    const { headingEl, wrapper } = headingWrapper(DE.heading)
    expect(headingEl).toBeVisible()
    expect(wrapper.style.getPropertyValue("--image-gallery-heading-copy-seat")).toBe(`${DE.seat}px`)
    expect(copyIslands().at(-1)).toEqual({
      instance: 1,
      island: ISLAND,
      props: { headingText: DE.heading, seat: DE.seat },
    })
  })

  it("never mounts the island or heading when showHeading is false (/images)", async () => {
    const user = userEvent.setup()
    renderGallery("en", false, { showHeading: false, viewerReturnTo: "/images" })

    expect(screen.queryByRole("heading", { level: 2 })).toBeNull()
    expect(screen.queryByText(EN.heading)).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(copyIslands()).toEqual([])
    expect(screen.getByTestId("artifact-gallery")).toBeInTheDocument()

    const link = screen.getByRole("link", { name: "Open Quarterly chart" })
    await user.click(link)
    expect(window.sessionStorage.getItem(IMAGES_FOCUS_KEY)).toBe(ID)
    expect(window.sessionStorage.getItem(LIBRARY_FOCUS_KEY)).toBeNull()
  })

  it("uses the images focus key for the /images opener when showHeading is true", async () => {
    const user = userEvent.setup()
    renderGallery("en", false, { showHeading: true, viewerReturnTo: "/images" })

    expect(copyIslands()).toEqual([{
      instance: 1,
      island: ISLAND,
      props: { headingText: EN.heading, seat: EN.seat },
    }])
    await user.click(screen.getByRole("link", { name: "Open Quarterly chart" }))
    expect(window.sessionStorage.getItem(IMAGES_FOCUS_KEY)).toBe(ID)
    expect(window.sessionStorage.getItem(LIBRARY_FOCUS_KEY)).toBeNull()
  })

  it("keeps visible break-words DOM copy and omits the island when the seat exceeds the cap", () => {
    const i18n = getI18n("en")
    const oversized = "x".repeat(20 * 7)
    i18n.load({ en: { "artifacts.galleryTitle": oversized } })
    try {
      expect(imageGalleryHeadingCopySeat(oversized)).toBeNull()
      renderGallery("en")
      const { headingEl, wrapper } = headingWrapper(oversized)
      expect(headingEl).toHaveClass("break-words")
      expect(wrapper).toHaveClass("mb-2")
      expect(wrapper.querySelector('[aria-hidden="true"]')).toBeNull()
      expect(screen.getByTestId("artifact-gallery-item")).toBeInTheDocument()
      expect(screen.queryByTestId("rune-surface")).toBeNull()
      expect(copyIslands()).toEqual([])
    } finally {
      i18n.load({ en: { "artifacts.galleryTitle": EN.heading } })
    }
  })

  it("renders nothing without image artifacts and mounts no island", () => {
    renderGallery("en", false, {
      artifacts: [artifact({ mime: "application/pdf" })],
    })
    expect(screen.queryByTestId("artifact-gallery")).toBeNull()
    expect(screen.queryByRole("heading", { level: 2 })).toBeNull()
    expect(screen.queryByTestId("rune-surface")).toBeNull()
    expect(copyIslands()).toEqual([])
  })
})
