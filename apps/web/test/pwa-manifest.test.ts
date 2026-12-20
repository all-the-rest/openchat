import { readFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import { describe, expect, it } from "vitest"
import sharp from "sharp"
import {
  BACKGROUND_COLOR,
  buildManifest,
  ICON_FILES,
  manifestJson,
  SHARE_FILE_ACCEPT,
  SHARE_TARGET_ACTION,
  SHORTCUT_ICON,
  THEME_COLOR,
  type WebAppManifest,
} from "../../../scripts/pwa-manifest.ts"

const WEB_DIR = dirname(dirname(fileURLToPath(import.meta.url)))
const committed = readFileSync(join(WEB_DIR, "public", "manifest.webmanifest"), "utf8")
const html = readFileSync(join(WEB_DIR, "index.html"), "utf8")

describe("web app manifest", () => {
  it("has installable fields, spec 08 colors and an explicit language", () => {
    const manifest: WebAppManifest = buildManifest()
    expect(manifest.name).toBe("OpenChat")
    expect(manifest.short_name).toBe("OpenChat")
    expect(manifest.description.length).toBeGreaterThan(0)
    expect(manifest.start_url).toBe("/")
    expect(manifest.scope).toBe("/")
    expect(manifest.display).toBe("standalone")
    expect(manifest.theme_color).toBe(THEME_COLOR)
    expect(manifest.background_color).toBe(BACKGROUND_COLOR)
    expect(manifest.theme_color).toBe("#0f1115")
    expect(manifest.categories).toContain("productivity")
    expect(manifest.lang).toBe("en")
  })

  it("declares every committed icon with a PNG type and the right sizes", () => {
    const { icons } = buildManifest()
    expect(icons).toHaveLength(ICON_FILES.length)
    for (const spec of ICON_FILES) {
      const icon = icons.find((entry) => entry.src === `icons/${spec.file}`)
      expect(icon, spec.file).toBeDefined()
      expect(icon?.sizes).toBe(`${spec.size}x${spec.size}`)
      expect(icon?.type).toBe("image/png")
      expect(icon?.purpose).toBe(spec.purpose === "maskable" ? "maskable" : undefined)
    }
    expect(icons.filter((entry) => entry.purpose === "maskable")).toHaveLength(1)
  })

  it("declares home-screen shortcuts for New chat and Search on the committed 192px icon (#86)", async () => {
    const manifest = buildManifest()
    expect(manifest.shortcuts).toHaveLength(2)
    expect(manifest.shortcuts[0]).toMatchObject({
      name: "New chat",
      short_name: "New chat",
      url: "/",
      icons: [{ ...SHORTCUT_ICON }],
    })
    expect(manifest.shortcuts[1]).toMatchObject({
      name: "Search",
      short_name: "Search",
      url: "/search",
      icons: [{ ...SHORTCUT_ICON }],
    })
    // The shortcut icon is a committed file at its declared dimensions.
    const iconPath = join(WEB_DIR, "public", SHORTCUT_ICON.src)
    const meta = await sharp(readFileSync(iconPath)).metadata()
    expect(meta.format).toBe("png")
    expect(meta.width).toBe(192)
    expect(meta.height).toBe(192)
    expect(SHORTCUT_ICON.sizes).toBe("192x192")
  })

  it("declares a POST share_target with files on the /share action (#105)", () => {
    const manifest = buildManifest()
    expect(SHARE_TARGET_ACTION).toBe("/share")
    expect(manifest.share_target).toEqual({
      action: "/share",
      method: "POST",
      enctype: "multipart/form-data",
      params: {
        title: "title",
        text: "text",
        url: "url",
        files: [{ name: "files", accept: [...SHARE_FILE_ACCEPT] }],
      },
    })
    // The files field name is what the BFF ingest reads back.
    expect(manifest.share_target.params.files[0]?.name).toBe("files")
    // Only types the chat-file upload actually accepts are advertised.
    expect(manifest.share_target.params.files[0]?.accept).toContain("image/png")
    expect(manifest.share_target.params.files[0]?.accept).not.toContain("image/svg+xml")
  })

  it("committed manifest matches the generator byte for byte", () => {
    expect(committed).toBe(manifestJson())
    const parsed = JSON.parse(committed) as WebAppManifest
    expect(parsed).toEqual(buildManifest())
  })

  it("is linked from index.html with its icons and theme color", () => {
    expect(html).toContain('rel="manifest" href="/manifest.webmanifest"')
    expect(html).toContain('name="theme-color" content="#0f1115"')
    expect(html).toContain('href="/icons/favicon-32.png"')
    expect(html).toContain('href="/icons/apple-touch-icon-180.png"')
  })
})
