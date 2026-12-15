import { describe, expect, it } from "vitest"
import { identitySanitize, sanitizeDeep, truncateChars } from "../src/hans-sanitize"

describe("Hans deep sanitization bounds", () => {
  it("bounds deep-sanitized object keys at 512 characters", () => {
    const longKey = "k".repeat(6_000)
    const clean = sanitizeDeep(
      { [longKey]: "v", short: "w" },
      identitySanitize,
    ) as Record<string, string>
    const keys = Object.keys(clean)
    expect(keys).toHaveLength(2)
    expect(keys[0]).toHaveLength(512)
    expect(keys[0]?.endsWith("…")).toBe(true)
    expect(keys[0]).not.toContain(longKey)
    expect(clean.short).toBe("w")
  })

  it("truncates deep strings and keys by code point, never splitting a surrogate pair", () => {
    const loneSurrogate =
      /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/
    // A 512-code-point key ending in an astral character stays intact:
    // a UTF-16 slice at 511 units would keep only its high surrogate.
    const key = `${"k".repeat(510)}😀xx`
    const shortKey = `${"k".repeat(510)}😀`
    expect(truncateChars(shortKey, 512)).toBe(shortKey)
    // Forced truncation lands after a whole astral character.
    const truncatedKey = truncateChars(key, 512)
    expect(Array.from(truncatedKey)).toHaveLength(512)
    expect(truncatedKey.endsWith("…")).toBe(true)
    expect(truncatedKey).toContain("😀")
    expect(loneSurrogate.test(truncatedKey)).toBe(false)

    // Value cap: astral character straddling the old UTF-16 boundary.
    const value = `${"a".repeat(4_094)}😀${"b".repeat(100)}`
    const clean = sanitizeDeep(value, identitySanitize) as string
    expect(Array.from(clean)).toHaveLength(4_096)
    expect(clean).toContain("😀")
    expect(clean.endsWith("…")).toBe(true)
    expect(loneSurrogate.test(clean)).toBe(false)
    expect(() => encodeURIComponent(clean)).not.toThrow()

    const cleanKeyed = sanitizeDeep({ [key]: "v" }, identitySanitize) as Record<
      string,
      string
    >
    const [onlyKey] = Object.keys(cleanKeyed)
    expect(onlyKey).toBe(truncatedKey)
    expect(loneSurrogate.test(onlyKey ?? "")).toBe(false)
  })
})
