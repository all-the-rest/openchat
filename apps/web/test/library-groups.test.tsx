import type { ArtifactResponse } from "@openchat/contracts"
import { describe, expect, it } from "vitest"
import { partitionLibraryArtifacts } from "../src/artifacts/libraryGroups"
import {
  IMAGES_FOCUS_KEY,
  IMAGES_SCROLL_KEY,
  LIBRARY_FOCUS_KEY,
  LIBRARY_SCROLL_KEY,
  MAX_SCROLL_POSITION,
  readFocusArtifact,
  readScrollPosition,
  saveFocusArtifact,
  saveScrollPosition,
} from "../src/artifacts/scrollRestore"

const SIG = "s".repeat(43)

function artifact(overrides: Partial<ArtifactResponse> = {}): ArtifactResponse {
  const id = overrides.id ?? "a".repeat(64)
  return {
    id,
    title: "Interest calculator",
    bytes: 4096,
    createdAt: "2026-11-18T12:00:00.000Z",
    url: `https://artifacts.example.test/a/${id}?exp=1763488800&sig=${SIG}`,
    expiresAt: "2026-11-18T13:00:00.000Z",
    ...overrides,
  }
}

const htmlDoc = () => artifact({ id: "1".repeat(64), title: "Calculator", mime: "text/html" })
const pdfDoc = () =>
  artifact({ id: "2".repeat(64), title: "Report", mime: "application/pdf" })
const pngImage = () =>
  artifact({ id: "3".repeat(64), title: "Chart", mime: "image/png" })
const binFile = () =>
  artifact({ id: "4".repeat(64), title: "Data dump", mime: "application/octet-stream" })
const untrustedImage = () =>
  artifact({
    id: "5".repeat(64),
    title: "Hotlinked chart",
    mime: "image/png",
    url: "https://cdn.example.net/chart.png",
  })

const ORIGIN = "https://artifacts.example.test"
const foreignSignedImage = () =>
  artifact({
    id: "6".repeat(64),
    title: "Foreign signed chart",
    mime: "image/png",
    url: `https://cdn.example.net/a/${"6".repeat(64)}?exp=1763488800&sig=${SIG}`,
  })

describe("library grouping (pure partition)", () => {
  it("pins images to the supplied artifact origin: a foreign signed-shaped URL goes to files (#104)", () => {
    const items = [pngImage(), foreignSignedImage()]
    const pinned = partitionLibraryArtifacts(items, ORIGIN)
    expect(pinned.images.map((item) => item.id)).toEqual([pngImage().id])
    expect(pinned.files.map((item) => item.id)).toEqual([foreignSignedImage().id])
    // Fail-closed null pin: even the correct-origin image leaves the
    // images bucket (it stays reachable as a file row).
    const unpinned = partitionLibraryArtifacts(items, null)
    expect(unpinned.images).toEqual([])
    expect(unpinned.files.map((item) => item.id)).toEqual(items.map((item) => item.id))
  })

  it("is exhaustive and disjoint, keeps BFF order, and sends untrusted images to files", () => {
    const items = [binFile(), pngImage(), htmlDoc(), untrustedImage(), pdfDoc()]
    const groups = partitionLibraryArtifacts(items, ORIGIN)
    expect(groups.documents.map((item) => item.id)).toEqual([htmlDoc().id, pdfDoc().id])
    expect(groups.images.map((item) => item.id)).toEqual([pngImage().id])
    expect(groups.files.map((item) => item.id)).toEqual([binFile().id, untrustedImage().id])
    expect(groups.documents.length + groups.images.length + groups.files.length).toBe(items.length)
  })
})

describe("scroll position storage", () => {
  it("round-trips per page and reads malformed or unavailable storage as 0", () => {
    saveScrollPosition(LIBRARY_SCROLL_KEY, 240)
    saveScrollPosition(IMAGES_SCROLL_KEY, 96.4)
    expect(readScrollPosition(LIBRARY_SCROLL_KEY)).toBe(240)
    expect(readScrollPosition(IMAGES_SCROLL_KEY)).toBe(96)
    window.sessionStorage.setItem(LIBRARY_SCROLL_KEY, "not-a-number")
    expect(readScrollPosition(LIBRARY_SCROLL_KEY)).toBe(0)
    expect(readScrollPosition(LIBRARY_SCROLL_KEY, null)).toBe(0)
    saveScrollPosition(LIBRARY_SCROLL_KEY, -5)
    expect(readScrollPosition(LIBRARY_SCROLL_KEY)).toBe(0)
  })

  it("clamps poisoned scroll values and never throws", () => {
    window.sessionStorage.setItem(LIBRARY_SCROLL_KEY, "999999999999")
    expect(readScrollPosition(LIBRARY_SCROLL_KEY)).toBe(MAX_SCROLL_POSITION)
    window.sessionStorage.setItem(LIBRARY_SCROLL_KEY, "-50")
    expect(readScrollPosition(LIBRARY_SCROLL_KEY)).toBe(0)
    saveScrollPosition(LIBRARY_SCROLL_KEY, 10 ** 12)
    expect(readScrollPosition(LIBRARY_SCROLL_KEY)).toBe(MAX_SCROLL_POSITION)
  })

  it("round-trips only well-formed opener ids and rejects poison", () => {
    saveFocusArtifact(LIBRARY_FOCUS_KEY, htmlDoc().id)
    expect(readFocusArtifact(LIBRARY_FOCUS_KEY)).toBe(htmlDoc().id)
    window.sessionStorage.setItem(IMAGES_FOCUS_KEY, "https://evil.example/a/x")
    expect(readFocusArtifact(IMAGES_FOCUS_KEY)).toBeNull()
    saveFocusArtifact(IMAGES_FOCUS_KEY, "not-an-artifact-id")
    expect(readFocusArtifact(IMAGES_FOCUS_KEY)).toBeNull()
  })
})
