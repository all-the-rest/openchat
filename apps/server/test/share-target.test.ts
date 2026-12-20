import { describe, expect, it } from "vitest"
import { Hono } from "hono"
import { CHAT_FILE_MAX_BYTES } from "@openchat/contracts"
import type { AppEnv } from "../src/app"
import { bodyCapForPath } from "../src/body-cap"
import { isSafeFileName } from "../src/chat-files-paths"
import { json, login, makeServer } from "./helpers"
import {
  registerShareTargetRoutes,
  SHARE_REDIRECT_MAX_LENGTH,
  sharedFileName,
} from "../src/share-target-routes"
import {
  createShareTargetStore,
  SHARE_TARGET_BODY_MAX_BYTES,
  SHARE_TARGET_FILE_MAX_BYTES,
  SHARE_TARGET_STASH_TTL_MS,
  ShareTargetError,
  type StashedShareFile,
} from "../src/share-target-store"
import { FixedWindowThrottle } from "../src/throttle"

function file(name: string, size: number): StashedShareFile {
  return { name, bytes: new Uint8Array(size) }
}

describe("share-target stash store", () => {
  it("hands a share out exactly once and remembers its expiry", () => {
    let now = 1000
    const store = createShareTargetStore({ now: () => now })
    const { token, expiresAt } = store.stash({
      title: "Hello",
      text: "body",
      url: "https://example.com",
      files: [file("a.png", 3)],
    })
    expect(token.length).toBeGreaterThan(20)
    expect(expiresAt).toBe(1000 + SHARE_TARGET_STASH_TTL_MS)

    const claimed = store.claim(token)
    expect(claimed).toMatchObject({ title: "Hello", text: "body", url: "https://example.com" })
    expect(claimed?.files[0]?.name).toBe("a.png")
    expect(claimed?.files[0]?.bytes.byteLength).toBe(3)
    // One-time: the second claim finds nothing, and the bytes are gone.
    expect(store.claim(token)).toBeUndefined()
    expect(store.usage()).toEqual({ entries: 0, bytes: 0 })
    now += 1
  })

  it("expires entries by the clock and prunes them lazily", () => {
    let now = 1000
    const store = createShareTargetStore({ now: () => now, ttlMs: 50 })
    const { token } = store.stash({ title: "", text: "", url: "", files: [] })
    now += 50
    expect(store.claim(token)).toBeUndefined()
    expect(store.usage().entries).toBe(0)

    const second = store.stash({ title: "", text: "", url: "", files: [] })
    now += 51
    expect(store.usage()).toEqual({ entries: 0, bytes: 0 })
    expect(store.claim(second.token)).toBeUndefined()
  })

  it("rejects a share over the file, share or count cap", () => {
    const store = createShareTargetStore({
      maxFiles: 2,
      fileMaxBytes: 10,
      shareMaxBytes: 15,
    })
    const failure = (run: () => unknown): string | undefined => {
      try {
        run()
        return undefined
      } catch (error) {
        return error instanceof ShareTargetError ? error.code : "other"
      }
    }
    expect(
      failure(() =>
        store.stash({ title: "", text: "", url: "", files: [file("a", 1), file("b", 1), file("c", 1)] }),
      ),
    ).toBe("too-many-files")
    expect(failure(() => store.stash({ title: "", text: "", url: "", files: [file("a", 11)] }))).toBe(
      "file-too-large",
    )
    expect(
      failure(() => store.stash({ title: "", text: "", url: "", files: [file("a", 10), file("b", 6)] })),
    ).toBe("share-too-large")
    // Exactly at the caps is accepted.
    expect(store.stash({ title: "", text: "", url: "", files: [file("a", 10), file("b", 5)] })).toBeDefined()
  })

  it("evicts the oldest entry to stay inside the entry and byte caps", () => {
    const store = createShareTargetStore({
      maxEntries: 2,
      maxTotalBytes: 10,
      fileMaxBytes: 10,
      shareMaxBytes: 10,
    })
    const first = store.stash({ title: "1", text: "", url: "", files: [file("a", 4)] })
    const second = store.stash({ title: "2", text: "", url: "", files: [file("b", 4)] })
    expect(store.usage()).toEqual({ entries: 2, bytes: 8 })

    // Entry cap: the oldest goes.
    const third = store.stash({ title: "3", text: "", url: "", files: [file("c", 1)] })
    // Byte cap: 4 + 1 resident, a 7-byte share evicts the 4-byte one.
    const fourth = store.stash({ title: "4", text: "", url: "", files: [file("d", 7)] })

    expect(store.claim(first.token)).toBeUndefined()
    expect(store.claim(second.token)).toBeUndefined()
    expect(store.claim(third.token)).toBeDefined()
    expect(store.claim(fourth.token)).toBeDefined()
  })

  it("pins the defaults to the FR-26 attachment bound", () => {
    expect(SHARE_TARGET_FILE_MAX_BYTES).toBe(CHAT_FILE_MAX_BYTES)
    expect(SHARE_TARGET_BODY_MAX_BYTES).toBeGreaterThan(SHARE_TARGET_FILE_MAX_BYTES)
    expect(bodyCapForPath("/share")).toBe(SHARE_TARGET_BODY_MAX_BYTES)
    // Every other path keeps its own cap; the share route is exact-match.
    expect(bodyCapForPath("/share/x")).toBeLessThan(SHARE_TARGET_BODY_MAX_BYTES)
  })
})

describe("shared file names", () => {
  it("keeps safe names and repairs hostile ones into one safe segment", () => {
    expect(sharedFileName("Screenshot 2026.png")).toBe("Screenshot 2026.png")
    for (const raw of ["../etc/passwd", ".env", "dir\\file.txt", "a\u0000b.txt", "   ", "x".repeat(500)]) {
      const name = sharedFileName(raw)
      expect(isSafeFileName(name), `${raw} -> ${name}`).toBe(true)
    }
    expect(sharedFileName("../etc/passwd")).toBe("passwd")
    expect(sharedFileName(".env")).toBe("env")
    expect(sharedFileName("dir\\file.txt")).toBe("file.txt")
    expect(sharedFileName("   ")).toBe("shared-file")
    expect([...sharedFileName("x".repeat(500))].length).toBe(200)
  })
})

describe("share-target routes", () => {
  function multipart(fields: Record<string, string | { name: string; bytes: Uint8Array<ArrayBuffer> }[]>) {
    const form = new FormData()
    for (const [key, value] of Object.entries(fields)) {
      if (typeof value === "string") {
        form.set(key, value)
        continue
      }
      for (const entry of value) {
        form.append(key, new File([entry.bytes], entry.name))
      }
    }
    return form
  }

  it("keeps the GET text leg: a text-only POST redirects to /share?title…", async () => {
    const server = makeServer()
    const response = await server.app.request("/share", {
      method: "POST",
      body: multipart({ title: " Hello ", text: "one two", url: "https://example.com" }),
    })
    expect(response.status).toBe(303)
    expect(response.headers.get("location")).toBe(
      "/share?title=Hello&text=one+two&url=https%3A%2F%2Fexample.com",
    )
    expect(response.headers.get("cache-control")).toBe("no-store")
  })

  it("stashes files behind a one-time authenticated claim", async () => {
    const server = makeServer()
    const bytes = new TextEncoder().encode("shared bytes")
    const posted = await server.app.request("/share", {
      method: "POST",
      body: multipart({ title: "Title", text: "Text", files: [{ name: "../a.txt", bytes }] }),
    })
    expect(posted.status).toBe(303)
    const location = posted.headers.get("location") ?? ""
    expect(location).toMatch(/^\/share\?stash=[A-Za-z0-9_-]+$/)
    const token = location.slice("/share?stash=".length)

    // The claim is a session route: the OS share has no session, the app does.
    expect(
      (
        await server.app.request(`/api/share/stash/${token}`, {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(401)

    const cookie = await login(server)
    const claim = await server.app.request(`/api/share/stash/${token}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(claim.status).toBe(200)
    expect(claim.headers.get("cache-control")).toBe("no-store")
    expect(claim.headers.get("content-type")).toContain("multipart/form-data")
    const form = await claim.formData()
    expect(form.get("title")).toBe("Title")
    expect(form.get("text")).toBe("Text")
    const shared = form.getAll("files").filter((value): value is File => value instanceof File)
    expect(shared).toHaveLength(1)
    expect(shared[0]?.name).toBe("a.txt")
    expect(new Uint8Array(await shared[0]!.arrayBuffer())).toEqual(bytes)

    // Consumed: the same token is an honest 404 afterwards.
    const again = await server.app.request(`/api/share/stash/${token}`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(again.status).toBe(404)
    expect((await json<{ error: { code: string } }>(again)).error.code).toBe("share_unknown")
  })

  it("answers an unknown or expired stash like a missing one", async () => {
    const server = makeServer()
    const cookie = await login(server)
    const response = await server.app.request("/api/share/stash/not-a-real-token", {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(response.status).toBe(404)
  })

  it("rejects an unsupported content type with an in-app error", async () => {
    const server = makeServer()
    const response = await server.app.request("/share", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: "{}",
    })
    expect(response.status).toBe(303)
    expect(response.headers.get("location")).toBe("/share?shareError=invalid")
  })

  it("answers malformed multipart with the in-app error, never a 500", async () => {
    const server = makeServer()
    // No boundary at all: formData() rejects before parsing anything.
    const noBoundary = await server.app.request("/share", {
      method: "POST",
      headers: { "content-type": "multipart/form-data" },
      body: "garbage bytes, not a multipart body",
    })
    expect(noBoundary.status).toBe(303)
    expect(noBoundary.headers.get("location")).toBe("/share?shareError=invalid")

    // A boundary but a truncated part (no closing delimiter).
    const truncated = await server.app.request("/share", {
      method: "POST",
      headers: { "content-type": "multipart/form-data; boundary=xyz" },
      body: '--xyz\r\nContent-Disposition: form-data; name="text"\r\n\r\nhello',
    })
    expect(truncated.status).toBe(303)
    expect(truncated.headers.get("location")).toBe("/share?shareError=invalid")
  })

  it("refuses an oversized declared Content-Length before parsing", async () => {
    const server = makeServer()
    const response = await server.app.request("/share", {
      method: "POST",
      headers: {
        "content-type": "multipart/form-data; boundary=xyz",
        "content-length": String(SHARE_TARGET_BODY_MAX_BYTES + 1),
      },
      body: "--xyz--",
    })
    expect(response.status).toBe(303)
    expect(response.headers.get("location")).toBe("/share?shareError=too_large")
  })

  it("stashes a text share whose draft URL would exceed the redirect bound", async () => {
    const server = makeServer()
    // 4000 code points, each percent-encoded to six bytes: far past 8 KiB.
    const longText = "ü".repeat(4000)
    const posted = await server.app.request("/share", {
      method: "POST",
      body: multipart({ text: longText }),
    })
    expect(posted.status).toBe(303)
    const location = posted.headers.get("location") ?? ""
    expect(location).toMatch(/^\/share\?stash=[A-Za-z0-9_-]+$/)
    expect(location.length).toBeLessThanOrEqual(SHARE_REDIRECT_MAX_LENGTH)

    const cookie = await login(server)
    const claim = await server.app.request(
      `/api/share/stash/${location.slice("/share?stash=".length)}`,
      {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      },
    )
    expect(claim.status).toBe(200)
    const form = await claim.formData()
    expect(form.get("text")).toBe(longText)
    expect(form.getAll("files")).toEqual([])
  })

  it("throttles the public ingest per address", async () => {
    const app = new Hono<AppEnv>()
    registerShareTargetRoutes(app, {
      store: createShareTargetStore(),
      trustProxy: false,
      throttle: new FixedWindowThrottle({ limit: 1, windowMs: 60_000 }),
    })
    const body = multipart({ text: "one" })
    const first = await app.request("/share", { method: "POST", body })
    expect(first.status).toBe(303)
    expect(first.headers.get("location")).toBe("/share?text=one")
    const second = await app.request("/share", {
      method: "POST",
      body: multipart({ text: "two" }),
    })
    expect(second.status).toBe(303)
    expect(second.headers.get("location")).toBe("/share?shareError=busy")
  })

  it("redirects oversize and over-count shares to the in-app error", async () => {
    const app = new Hono<AppEnv>()
    registerShareTargetRoutes(app, {
      store: createShareTargetStore({ maxFiles: 1, fileMaxBytes: 3, shareMaxBytes: 3 }),
      trustProxy: false,
    })
    const tooLarge = await app.request("/share", {
      method: "POST",
      body: multipart({ files: [{ name: "a.txt", bytes: new Uint8Array(4) }] }),
    })
    expect(tooLarge.headers.get("location")).toBe("/share?shareError=too_large")

    const tooMany = await app.request("/share", {
      method: "POST",
      body: multipart({
        files: [
          { name: "a.txt", bytes: new Uint8Array(1) },
          { name: "b.txt", bytes: new Uint8Array(1) },
        ],
      }),
    })
    expect(tooMany.headers.get("location")).toBe("/share?shareError=too_many")

    // Nothing was stashed by the rejected attempts.
    const accepted = await app.request("/share", {
      method: "POST",
      body: multipart({ files: [{ name: "a.txt", bytes: new Uint8Array(3) }] }),
    })
    expect(accepted.headers.get("location")).toMatch(/^\/share\?stash=/)
  })
})
