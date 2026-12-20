import { afterEach, describe, expect, it, vi } from "vitest"
import { claimShareStash, ShareStashError } from "../src/pwa/share-stash"

/** A 200 response whose parsed form is stubbed (jsdom has no multipart encoder). */
function stashResponse(form: FormData): Response {
  const response = new Response(null, { status: 200 })
  vi.spyOn(response, "formData").mockResolvedValue(form)
  return response
}

afterEach(() => {
  vi.unstubAllGlobals()
})

describe("share stash claim (#105)", () => {
  it("posts the token and parses text fields plus files", async () => {
    const form = new FormData()
    form.set("title", "Hello")
    form.set("text", "body")
    form.set("url", "https://example.com")
    form.append("files", new File(["png"], "photo.png", { type: "image/png" }))
    const fetchMock = vi.fn().mockResolvedValue(stashResponse(form))
    vi.stubGlobal("fetch", fetchMock)

    const claim = await claimShareStash("tok en/+")
    expect(claim.title).toBe("Hello")
    expect(claim.text).toBe("body")
    expect(claim.url).toBe("https://example.com")
    expect(claim.files.map((file) => file.name)).toEqual(["photo.png"])

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit]
    expect(url).toBe("/api/share/stash/tok%20en%2F%2B")
    expect(init).toMatchObject({
      method: "POST",
      credentials: "same-origin",
      body: "{}",
    })
  })

  it("treats a consumed or expired stash as unknown", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 404 })))
    await expect(claimShareStash("token")).rejects.toMatchObject({ code: "unknown" })
  })

  it("maps other HTTP failures, network errors and a malformed body to failed", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(null, { status: 500 })))
    await expect(claimShareStash("token")).rejects.toMatchObject({ code: "failed" })

    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new TypeError("offline")))
    await expect(claimShareStash("token")).rejects.toBeInstanceOf(ShareStashError)

    const malformed = new Response(null, { status: 200 })
    vi.spyOn(malformed, "formData").mockRejectedValue(new TypeError("bad boundary"))
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(malformed))
    await expect(claimShareStash("token")).rejects.toMatchObject({ code: "failed" })
  })
})
