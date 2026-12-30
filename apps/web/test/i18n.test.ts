import { describe, expect, it } from "vitest"
import { catalogs, translate, type MessageKey } from "../src/i18n"

describe("i18n", () => {
  it("keeps the English and German key sets identical", () => {
    expect(Object.keys(catalogs.de).sort()).toEqual(Object.keys(catalogs.en).sort())
  })

  it("never returns a raw key for any catalog entry", () => {
    for (const key of Object.keys(catalogs.en) as MessageKey[]) {
      expect(translate("en", key)).not.toBe(key)
      expect(translate("de", key)).not.toBe(key)
    }
  })

  it("interpolates named placeholders", () => {
    expect(translate("en", "render.errorCode", { code: "rate_limit" })).toBe("Code: rate_limit")
    expect(translate("de", "render.errorCode", { code: "rate_limit" })).toBe("Code: rate_limit")
    expect(translate("en", "search.groupCount", { count: 2 })).toBe("2 found")
    expect(translate("de", "search.groupCount", { count: 2 })).toBe("2 gefunden")
  })
})
