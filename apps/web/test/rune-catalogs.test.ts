import { describe, expect, it } from "vitest"
import {
  buildRuneCatalogs,
  emitRuneCatalogs,
  toRuneCatalogs,
} from "../scripts/rune-catalogs.ts"

const catalogs = {
  en: { "b.key": "Second", "a.key": "First", "c.key": "{n, plural, one {# file} other {# files}}" },
  de: { "a.key": "Erste", "b.key": "", "c.key": "{n, plural, one {# Datei} other {# Dateien}}" },
}

describe("rune catalogs", () => {
  it("writes one sorted JSON catalog per locale and drops empty translations", () => {
    const result = toRuneCatalogs(catalogs)
    expect(JSON.parse(result.messages.get("app/en.json") ?? "")).toEqual({
      "a.key": "First",
      "b.key": "Second",
      "c.key": "{n, plural, one {# file} other {# files}}",
    })
    // `b.key` is untranslated in German: omitted so Rune falls back to `en`.
    expect(JSON.parse(result.messages.get("app/de.json") ?? "")).toEqual({
      "a.key": "Erste",
      "c.key": "{n, plural, one {# Datei} other {# Dateien}}",
    })
    expect(JSON.parse(result.manifest)).toEqual({
      layers: ["app"],
      locales: [
        { id: "en", tag: "en", label: "English" },
        { id: "de", tag: "de", label: "Deutsch" },
      ],
    })
  })

  it("rejects an empty source message", () => {
    expect(() => toRuneCatalogs({ en: { "a.key": "" }, de: {} })).toThrow(/a\.key is empty/)
  })

  it("rejects keys that rune-i18n would read as a plural family", () => {
    expect(() => toRuneCatalogs({ en: { "files.other": "files" }, de: {} })).toThrow(
      /plural category/,
    )
  })

  it("every committed catalog is in sync with the PO sources", async () => {
    const result = await buildRuneCatalogs()
    expect(emitRuneCatalogs(result, undefined, true)).toEqual([])
    const source = JSON.parse(result.messages.get("app/en.json") ?? "") as Record<string, string>
    expect(Object.keys(source).length).toBeGreaterThan(1600)
    expect(Object.values(source).every((message) => message.length > 0)).toBe(true)
  })
})
