import { describe, expect, it } from "vitest"
import { isTrustedArtifactUrl, mountIframeSlot } from "../src/rune/iframe-host"

describe("artifact iframe origin pin", () => {
  it("accepts only exact HTTP(S) origins and normalizes case/default ports", () => {
    expect(
      isTrustedArtifactUrl(
        "https://artifacts.example.test/item/1?download=1",
        "https://artifacts.example.test",
      ),
    ).toBe(true)
    expect(
      isTrustedArtifactUrl(
        "HTTPS://ARTIFACTS.EXAMPLE.TEST:443/item",
        "https://artifacts.example.test",
      ),
    ).toBe(true)
    expect(isTrustedArtifactUrl("http://localhost:80/item", "HTTP://LOCALHOST")).toBe(true)
    expect(isTrustedArtifactUrl("https://[::1]:443/item", "https://[0:0:0:0:0:0:0:1]")).toBe(true)
  })

  it("rejects host tricks, credentials, malformed origins, and unsafe characters", () => {
    const allowed = "https://artifacts.example.test"
    for (const url of [
      "https://other.example.test/item",
      "https://evil-artifacts.example.test/item",
      "https://artifacts.example.test.evil/item",
      "https://artifacts.example.test@evil.test/item",
      "https://artifacts.example.test\\@evil.test/item",
      "https://artifacts.example.test /item",
      "https://artifacts.example.test\t/item",
      "javascript://artifacts.example.test/item",
      "https:///item",
      "https://artifacts.example.test:99999/item",
      "/relative/item",
    ]) {
      expect(isTrustedArtifactUrl(url, allowed)).toBe(false)
    }
    expect(isTrustedArtifactUrl("https://artifacts.example.test/item", `${allowed}/path`)).toBe(false)
    expect(isTrustedArtifactUrl("http://artifacts.example.test/item", allowed)).toBe(false)
  })

  it("mounts a sandboxed, no-referrer frame after clearing the slot", () => {
    const slot = document.createElement("div")
    slot.append(document.createElement("span"))

    const frame = mountIframeSlot(slot, "https://artifacts.example.test/view", "https://artifacts.example.test")
    expect(slot.children).toHaveLength(1)
    expect(slot.firstElementChild).toBe(frame)
    expect(frame.src).toBe("https://artifacts.example.test/view")
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
    expect(frame.referrerPolicy).toBe("no-referrer")
    expect(frame.hasAttribute("allow")).toBe(false)
  })

  it("throws before clearing a slot for an untrusted URL", () => {
    const slot = document.createElement("div")
    const existing = document.createElement("span")
    slot.append(existing)

    expect(() =>
      mountIframeSlot(slot, "https://evil.example.test/view", "https://artifacts.example.test"),
    ).toThrow(TypeError)
    expect(slot.firstElementChild).toBe(existing)
  })
})
