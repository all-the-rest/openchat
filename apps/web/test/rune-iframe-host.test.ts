import { describe, expect, it, vi } from "vitest"
import { isTrustedArtifactUrl, mountIframeSlot } from "../src/rune/iframe-host"

const ARTIFACT_ID = "a".repeat(64)
const OTHER_ARTIFACT_ID = "b".repeat(64)
const SIGNATURE = "s".repeat(43)
const EXPIRY = "1763488800"
const ORIGIN = "https://artifacts.example.test"

function signedUrl(
  origin = ORIGIN,
  path = `/a/${ARTIFACT_ID}`,
  query = `exp=${EXPIRY}&sig=${SIGNATURE}`,
): string {
  return `${origin}${path}?${query}`
}

describe("artifact iframe URL trust", () => {
  it("accepts only signed URLs for the expected id on the exact HTTP(S) origin", () => {
    expect(isTrustedArtifactUrl(signedUrl(), ARTIFACT_ID, ORIGIN)).toBe(true)
    expect(isTrustedArtifactUrl(signedUrl(ORIGIN, `/base/a/${ARTIFACT_ID}/`), ARTIFACT_ID, ORIGIN)).toBe(true)
    expect(isTrustedArtifactUrl(signedUrl(ORIGIN, `/base/a/${ARTIFACT_ID}/extra`), ARTIFACT_ID, ORIGIN)).toBe(false)
    expect(
      isTrustedArtifactUrl(
        signedUrl(ORIGIN, `/a/o/${"0".repeat(32)}/${ARTIFACT_ID}`),
        ARTIFACT_ID,
        ORIGIN,
      ),
    ).toBe(true)
    expect(
      isTrustedArtifactUrl(
        signedUrl("HTTPS://ARTIFACTS.EXAMPLE.TEST:443"),
        ARTIFACT_ID,
        ORIGIN,
      ),
    ).toBe(true)
    expect(
      isTrustedArtifactUrl(
        signedUrl("http://localhost:80"),
        ARTIFACT_ID,
        "HTTP://LOCALHOST",
      ),
    ).toBe(true)
    expect(
      isTrustedArtifactUrl(
        signedUrl("https://192.168.0.1"),
        ARTIFACT_ID,
        "https://192.168.0.1",
      ),
    ).toBe(true)
    expect(
      isTrustedArtifactUrl(
        signedUrl("https://[::1]:443"),
        ARTIFACT_ID,
        "https://[0:0:0:0:0:0:0:1]",
      ),
    ).toBe(true)
  })

  it("rejects host tricks, credentials, malformed origins, and unsafe characters", () => {
    for (const origin of [
      "https://other.example.test",
      "https://evil-artifacts.example.test",
      "https://artifacts.example.test.evil",
      "https://artifacts.example.test@evil.test",
      "https://artifacts.example.test\\@evil.test",
      "https://artifacts.example.test ",
      "https://artifacts.example.test\t",
      "https://artifacts.example.test\u007f",
      "https://artifacts.example.test\u0080",
      "https://artifacts.example.test\u009f",
      "https://artifacts.example.test\u00a0",
      "https://999.999.999.999",
      "https://192.168.001.001",
      "https://12345",
      "javascript://artifacts.example.test",
      "https://",
      "https://artifacts.example.test:99999",
    ]) {
      expect(isTrustedArtifactUrl(signedUrl(origin), ARTIFACT_ID, ORIGIN)).toBe(false)
    }
    expect(
      isTrustedArtifactUrl(signedUrl(), ARTIFACT_ID, `${ORIGIN}/path`),
    ).toBe(false)
    expect(
      isTrustedArtifactUrl(signedUrl("http://artifacts.example.test"), ARTIFACT_ID, ORIGIN),
    ).toBe(false)
    expect(
      isTrustedArtifactUrl(
        `/a/${ARTIFACT_ID}?exp=${EXPIRY}&sig=${SIGNATURE}`,
        ARTIFACT_ID,
        ORIGIN,
      ),
    ).toBe(false)
  })

  it("rejects WHATWG legacy IPv4 aliases even when the pin repeats the alias", () => {
    const canonicalOrigin = new URL("https://127.0.0.1/a/id").origin
    for (const alias of [
      "https://0x7f000001",
      "https://127.1",
      "https://0177.0.0.1",
    ]) {
      expect(new URL(signedUrl(alias)).origin).toBe(canonicalOrigin)
      expect(isTrustedArtifactUrl(signedUrl(alias), ARTIFACT_ID, alias)).toBe(false)
    }

    expect(new URL(signedUrl("https://192.168.001.001")).origin).toBe("https://192.168.1.1")
    expect(
      isTrustedArtifactUrl(
        signedUrl("https://192.168.001.001"),
        ARTIFACT_ID,
        "https://192.168.001.001",
      ),
    ).toBe(false)
    expect(
      isTrustedArtifactUrl(
        signedUrl("https://evil.0x7f000001"),
        ARTIFACT_ID,
        "https://evil.0x7f000001",
      ),
    ).toBe(false)
  })

  it("rejects generic paths, mismatched ids, and malformed or missing signature fields", () => {
    const cases: Array<[string, string]> = [
      [signedUrl(ORIGIN, "/item"), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/${OTHER_ARTIFACT_ID}`), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/o/${"A".repeat(32)}/${ARTIFACT_ID}`), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/o/${"0".repeat(31)}/${ARTIFACT_ID}`), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/${ARTIFACT_ID}`, `sig=${SIGNATURE}`), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/${ARTIFACT_ID}`, `exp=${EXPIRY}`), ARTIFACT_ID],
      [
        signedUrl(
          ORIGIN,
          `/a/${ARTIFACT_ID}`,
          `exp=1234567890123456&sig=${SIGNATURE}`,
        ),
        ARTIFACT_ID,
      ],
      [
        signedUrl(ORIGIN, `/a/${ARTIFACT_ID}`, `exp=${EXPIRY}&sig=${"s".repeat(42)}`),
        ARTIFACT_ID,
      ],
      [
        signedUrl(
          ORIGIN,
          `/a/${ARTIFACT_ID}`,
          `exp=${EXPIRY}&exp=${EXPIRY}&sig=${SIGNATURE}`,
        ),
        ARTIFACT_ID,
      ],
      [signedUrl(), ""],
      [signedUrl(), "A".repeat(64)],
    ]

    for (const [url, id] of cases) {
      expect(isTrustedArtifactUrl(url, id, ORIGIN)).toBe(false)
    }
    expect(
      isTrustedArtifactUrl(signedUrl(), undefined as unknown as string, ORIGIN),
    ).toBe(false)
  })

  it("mounts a sandboxed, no-referrer frame after clearing the slot", () => {
    const slot = document.createElement("div")
    slot.append(document.createElement("span"))

    const url = signedUrl()
    const frame = mountIframeSlot(slot, url, ARTIFACT_ID, ORIGIN, {
      title: "Artifact preview",
      testId: "artifact-frame",
    })
    expect(slot.children).toHaveLength(1)
    expect(slot.firstElementChild).toBe(frame)
    expect(frame.src).toBe(url)
    expect(frame.title).toBe("Artifact preview")
    expect(frame.getAttribute("sandbox")).toBe("allow-scripts")
    expect(frame.referrerPolicy).toBe("no-referrer")
    expect(frame.loading).toBe("lazy")
    expect(frame.getAttribute("data-testid")).toBe("artifact-frame")
    expect(frame.hasAttribute("allow")).toBe(false)
  })

  it("never creates or assigns a frame for an invalid signed URL request", () => {
    const invalidRequests: Array<[string, string]> = [
      [signedUrl(ORIGIN, "/item"), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/${OTHER_ARTIFACT_ID}`), ARTIFACT_ID],
      [signedUrl(ORIGIN, `/a/${ARTIFACT_ID}`, `sig=${SIGNATURE}`), ARTIFACT_ID],
      [
        signedUrl(
          ORIGIN,
          `/a/${ARTIFACT_ID}`,
          `exp=1234567890123456&sig=${SIGNATURE}`,
        ),
        ARTIFACT_ID,
      ],
      [signedUrl(ORIGIN, `/a/${ARTIFACT_ID}`, `exp=${EXPIRY}&sig=bad`), ARTIFACT_ID],
      [signedUrl(), ""],
    ]

    for (const [url, artifactId] of invalidRequests) {
      const slot = document.createElement("div")
      slot.append(document.createElement("span"))
      const createElement = vi.spyOn(slot.ownerDocument, "createElement")

      expect(() =>
        mountIframeSlot(slot, url, artifactId, ORIGIN, { title: "Artifact preview" }),
      ).toThrow(TypeError)
      expect(createElement).not.toHaveBeenCalledWith("iframe")
      expect(slot.children).toHaveLength(0)
      createElement.mockRestore()
    }
  })
})
