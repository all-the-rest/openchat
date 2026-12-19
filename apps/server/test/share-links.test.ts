import { afterEach, describe, expect, it } from "vitest"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { createHash } from "node:crypto"
import { tmpdir } from "node:os"
import { join } from "node:path"
import type { Message, SharedChat, ShareLink, ShareLinkStatus } from "@openchat/contracts"
import { json, login, makeServer, TEST_PASSWORD_HASH } from "./helpers"
import { createShareStore, isActive, SHARE_FILE_NAME, ShareStoreError } from "../src/share-store"
import { sharedMessages, shareUrl } from "../src/share-routes"

const dirs: string[] = []

function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "openchat-share-"))
  dirs.push(dir)
  return dir
}

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const message = (overrides: Partial<Message>): Message => ({
  id: "msg_1",
  sessionID: "ses_1",
  role: "user",
  parts: [],
  created: 1,
  status: "complete",
  ...overrides,
})

describe("share store", () => {
  it("mints a token, keeps only its hash, and finds the record again", async () => {
    const dir = tempDir()
    const store = createShareStore({ dir, now: () => 1000 })
    const { record, token } = await store.mint({
      sessionID: "ses_1",
      owner: "u1",
      title: "Hello",
    })

    expect(token.length).toBeGreaterThan(20)
    expect(record.tokenHash).toBe(createHash("sha256").update(token).digest("hex"))
    expect(record.tokenHash).not.toContain(token)
    expect(record.expiresAt).toBe(1000 + 7 * 24 * 60 * 60 * 1000)
    expect((await store.byToken(token))?.id).toBe(record.id)
    expect((await store.activeForSession("ses_1"))?.id).toBe(record.id)

    // Persisted: a fresh instance (a restart) resolves the same token.
    const reopened = createShareStore({ dir, now: () => 1000 })
    expect((await reopened.byToken(token))?.id).toBe(record.id)
  })

  it("rotates: minting again revokes the previous link of the chat", async () => {
    const dir = tempDir()
    let now = 1000
    const store = createShareStore({ dir, now: () => now })
    const first = await store.mint({ sessionID: "ses_1", owner: "u1", title: "A" })
    now += 10
    const second = await store.mint({ sessionID: "ses_1", owner: "u1", title: "A" })

    expect((await store.byToken(first.token))?.revokedAt).toBe(1000 + 10)
    expect(isActive((await store.byToken(first.token))!, now)).toBe(false)
    expect(isActive((await store.byToken(second.token))!, now)).toBe(true)
    expect((await store.activeForSession("ses_1"))?.id).toBe(second.record.id)
  })

  it("expires by the clock and revokes one link or a whole session", async () => {
    const dir = tempDir()
    let now = 1000
    const store = createShareStore({ dir, now: () => now })
    const { record, token } = await store.mint({
      sessionID: "ses_1",
      owner: "u1",
      title: "A",
      ttlMs: 50,
    })
    now += 51
    expect(isActive((await store.byToken(token))!, now)).toBe(false)
    expect(await store.activeForSession("ses_1")).toBeUndefined()

    const again = await store.mint({ sessionID: "ses_2", owner: "u1", title: "B" })
    await store.revoke(again.record.id)
    expect(isActive((await store.byToken(again.token))!, now)).toBe(false)

    const third = await store.mint({ sessionID: "ses_3", owner: "u1", title: "C" })
    await store.revokeSession("ses_3")
    expect(isActive((await store.byToken(third.token))!, now)).toBe(false)
    expect(record.id).not.toBe(again.record.id)
  })

  it("fails closed on a corrupt store file instead of overwriting it", async () => {
    const dir = tempDir()
    writeFileSync(join(dir, SHARE_FILE_NAME), "{ not json")
    const store = createShareStore({ dir })
    await expect(store.byToken("x")).rejects.toBeInstanceOf(ShareStoreError)
    await expect(
      store.mint({ sessionID: "ses_1", owner: "u1", title: "A" }),
    ).rejects.toBeInstanceOf(ShareStoreError)
    // The unreadable file is untouched.
    expect(readFileSync(join(dir, SHARE_FILE_NAME), "utf8")).toBe("{ not json")
  })

  it("caps the stored records, dropping the oldest", async () => {
    const dir = tempDir()
    const store = createShareStore({ dir, now: () => 1000 })
    let last: { token: string } | undefined
    for (let index = 0; index < 505; index += 1) {
      last = await store.mint({ sessionID: `ses_${index}`, owner: "u1", title: "T" })
    }
    const file = JSON.parse(readFileSync(join(dir, SHARE_FILE_NAME), "utf8")) as {
      shares: unknown[]
    }
    expect(file.shares).toHaveLength(500)
    expect(await store.byToken(last!.token)).toBeDefined()
  })
})

describe("shared transcript", () => {
  it("keeps text turns only and drops reasoning, tools, errors and artifacts", () => {
    const shared = sharedMessages([
      message({
        id: "msg_u",
        role: "user",
        parts: [{ type: "text", id: "p1", text: "question" }],
      }),
      message({
        id: "msg_a",
        role: "assistant",
        parts: [
          { type: "reasoning", id: "p2", text: "thinking" },
          {
            type: "tool",
            id: "p3",
            callID: "call_1",
            name: "files",
            status: "success",
            input: "{}",
            output: "secret file",
          },
          { type: "text", id: "p4", text: "answer" },
          {
            type: "artifact",
            id: "p5",
            artifactID: "art_1",
            title: "Report",
          },
        ],
      }),
      message({ id: "msg_s", role: "system", parts: [{ type: "text", id: "p6", text: "sys" }] }),
      message({ id: "msg_empty", role: "assistant", parts: [] }),
    ])

    expect(shared).toEqual([
      { id: "msg_u", role: "user", text: "question", created: 1 },
      { id: "msg_a", role: "assistant", text: "answer", created: 1 },
    ])
  })

  it("joins several text parts of one turn", () => {
    const shared = sharedMessages([
      message({
        parts: [
          { type: "text", id: "p1", text: "one" },
          { type: "text", id: "p2", text: "two" },
        ],
      }),
    ])
    expect(shared[0]?.text).toBe("one\n\ntwo")
  })

  it("builds a same-origin public path with an encoded token", () => {
    expect(shareUrl("a b/c")).toBe("/shared/a%20b%2Fc")
  })
})

describe("share routes", () => {
  async function setup() {
    const workspace = tempDir()
    const server = makeServer({ env: { WORKSPACE_DIR: workspace } })
    const cookie = await login(server)
    const session = await json<{ id: string; title: string }>(
      await server.app.request("/api/sessions", {
        method: "POST",
        headers: { cookie, "content-type": "application/json" },
        body: "{}",
      }),
    )
    await server.app.request(`/api/sessions/${session.id}/prompt`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: JSON.stringify({ text: "hello share" }),
    })
    return { server, cookie, session, workspace }
  }

  const create = async (
    app: Awaited<ReturnType<typeof setup>>["server"]["app"],
    cookie: string,
    id: string,
  ) =>
    app.request(`/api/sessions/${id}/share`, {
      method: "POST",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })

  it("requires a session for the owner routes", async () => {
    const { server, session } = await setup()
    expect((await server.app.request(`/api/sessions/${session.id}/share`)).status).toBe(401)
    expect((await create(server.app, "", session.id)).status).toBe(401)
    // The public prefix is exempt for GET only; the owner's revoke route is not.
    expect((await server.app.request("/api/shares/anything")).status).toBe(401)
    expect(
      (
        await server.app.request("/api/share/anything", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(401)
  })

  it("mints once, shows the status without the URL, and serves the public view", async () => {
    const { server, cookie, session } = await setup()

    const minted = await create(server.app, cookie, session.id)
    expect(minted.status).toBe(200)
    const link = await json<ShareLink>(minted)
    expect(link.url).toMatch(/^\/shared\/[A-Za-z0-9_-]+$/)

    const status = await json<ShareLinkStatus>(
      await server.app.request(`/api/sessions/${session.id}/share`, { headers: { cookie } }),
    )
    expect(status.share).toMatchObject({ id: link.id, expiresAt: link.expiresAt })
    expect(JSON.stringify(status)).not.toContain(link.url.slice("/shared/".length))

    // Anonymous read: no cookie, text turns only.
    const publicRead = await server.app.request(`/api/share/${link.url.slice("/shared/".length)}`)
    expect(publicRead.status).toBe(200)
    expect(publicRead.headers.get("cache-control")).toBe("no-store")
    const chat = await json<SharedChat>(publicRead)
    expect(chat.title).toBe(session.title)
    expect(chat.messages.map((entry) => entry.text)).toContain("hello share")

    // Revoking ends the public read; unknown tokens are the same 404.
    const revoke = await server.app.request(`/api/shares/${link.id}`, {
      method: "DELETE",
      headers: { cookie, "content-type": "application/json" },
      body: "{}",
    })
    expect(revoke.status).toBe(200)
    expect(
      (await server.app.request(`/api/share/${link.url.slice("/shared/".length)}`)).status,
    ).toBe(404)
    expect((await server.app.request("/api/share/unknown")).status).toBe(404)
    expect(
      (
        await json<ShareLinkStatus>(
          await server.app.request(`/api/sessions/${session.id}/share`, { headers: { cookie } }),
        )
      ).share,
    ).toBeNull()
  })

  it("answers an expired link like an unknown one", async () => {
    const workspace = tempDir()
    const token = "expired-token-value"
    const shareDir = join(workspace, "chats", ".shares")
    mkdirSync(shareDir, { recursive: true })
    writeFileSync(
      join(shareDir, SHARE_FILE_NAME),
      JSON.stringify({
        version: 1,
        shares: [
          {
            id: "old",
            sessionID: "ses_old",
            owner: "u1",
            tokenHash: createHash("sha256").update(token).digest("hex"),
            title: "Old",
            createdAt: 1,
            expiresAt: 2,
            revokedAt: null,
          },
        ],
      }),
    )
    const server = makeServer({ env: { WORKSPACE_DIR: workspace } })
    expect((await server.app.request(`/api/share/${token}`)).status).toBe(404)
  })

  it("hides another user's chat and link", async () => {
    const { server, cookie, session } = await setup()
    const link = await json<ShareLink>(await create(server.app, cookie, session.id))

    server.accounts.createUser({ email: "other@example.com", passwordHash: TEST_PASSWORD_HASH, role: "user" })
    const other = await login(server, "secret-password", "other@example.com")

    expect(
      (await server.app.request(`/api/sessions/${session.id}/share`, { headers: { cookie: other } }))
        .status,
    ).toBe(404)
    expect((await create(server.app, other, session.id)).status).toBe(404)
    expect(
      (
        await server.app.request(`/api/shares/${link.id}`, {
          method: "DELETE",
          headers: { cookie: other, "content-type": "application/json" },
          body: "{}",
        })
      ).status,
    ).toBe(404)

    // The owner's link still works after the failed attempts.
    expect(
      (await server.app.request(`/api/share/${link.url.slice("/shared/".length)}`)).status,
    ).toBe(200)
  })
})
