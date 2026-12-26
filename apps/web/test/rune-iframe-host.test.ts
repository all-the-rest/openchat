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
    expect(isTrustedArtifactUrl("https://192.168.0.1/item", "https://192.168.0.1")).toBe(true)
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
      "https://artifacts.example.test\u007f/item",
      "https://artifacts.example.test\u0080/item",
      "https://artifacts.example.test\u009f/item",
      "https://artifacts.example.test\u00a0/item",
      "https://999.999.999.999/item",
      "https://192.168.001.001/item",
      "https://12345/item",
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

  it("rejects WHATWG legacy IPv4 aliases even when the pin repeats the alias", () => {
    const canonicalOrigin = new URL("https://127.0.0.1/item").origin
    for (const alias of [
      "https://0x7f000001",
      "https://127.1",
      "https://0177.0.0.1",
    ]) {
      expect(new URL(`${alias}/item`).origin).toBe(canonicalOrigin)
      expect(isTrustedArtifactUrl(`${alias}/item`, alias)).toBe(false)
    }

    expect(new URL("https://192.168.001.001/item").origin).toBe("https://192.168.1.1")
    expect(
      isTrustedArtifactUrl(
        "https://192.168.001.001/item",
        "https://192.168.001.001",
      ),
    ).toBe(false)
    expect(
      isTrustedArtifactUrl(
        "https://evil.0x7f000001/item",
        "https://evil.0x7f000001",
      ),
    ).toBe(false)
  })

  it("mounts a sandboxed, no-referrer frame after clearing the slot", () => {
    const slot = document.createElement("div")
    slot.append(document.createElement("span"))

    const frame = mountIframeSlot(
      slot,
      "https://artifacts.example.test/view",
      "https://artifacts.example.test",
      { title: "Artifact preview", testId: "artifact-frame" },
    )
    expect(slot.children).toHaveLength(1)
    expect(slot.firstElementChild).toBe(frame)
    expect(frame.src).toBe("https://artifacts.example.test/view")
    expect(frame.title).toBe("Artifact preview")
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
    expect(frame.referrerPolicy).toBe("no-referrer")
    expect(frame.loading).toBe("lazy")
    expect(frame.getAttribute("data-testid")).toBe("artifact-frame")
    expect(frame.hasAttribute("allow")).toBe(false)
  })

  it("clears the slot before throwing for an untrusted URL", () => {
    const slot = document.createElement("div")
    slot.append(document.createElement("span"))

    expect(() =>
      mountIframeSlot(
        slot,
        "https://evil.example.test/view",
        "https://artifacts.example.test",
        { title: "Artifact preview" },
      ),
    ).toThrow(TypeError)
    expect(slot.children).toHaveLength(0)
  })
})
