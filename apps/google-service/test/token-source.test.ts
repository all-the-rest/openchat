import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomBytes } from "node:crypto"
import { afterEach, describe, expect, it } from "vitest"
import { GOOGLE_SCOPES } from "../src/auth/oauth"
import { TokenSource, type OAuthRefresher } from "../src/auth/token-source"
import { TokenStore, type StoredTokens } from "../src/auth/token-store"
import { GoogleError } from "../src/errors"
import { GmailApi } from "../src/google/gmail-api"
import { GoogleApiClient } from "../src/google/client"
import { gmailCall } from "../src/mcp/gmail"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const NOW = 1_700_000_000_000

function stored(overrides: Partial<StoredTokens> = {}): StoredTokens {
  return {
    refreshToken: "refresh-1",
    accessToken: "access-cached",
    accessExpiresAt: NOW + 10 * 60_000,
    scopes: [...GOOGLE_SCOPES],
    account: "owner@example.com",
    needsAuth: false,
    updatedAt: 0,
    ...overrides,
  }
}

async function makeSource(
  seed: StoredTokens,
  refresher: OAuthRefresher,
  webConfigured = true,
  desktopConfigured = true,
): Promise<{ source: TokenSource; store: TokenStore }> {
  const dir = mkdtempSync(join(tmpdir(), "google-token-source-"))
  dirs.push(dir)
  const store = new TokenStore({ file: join(dir, "tokens.json"), key: randomBytes(32) })
  await store.save(seed)
  return {
    source: new TokenSource({
      store,
      oauth: refresher,
      webConfigured,
      desktopConfigured,
      now: () => NOW,
      skewMs: 60_000,
    }),
    store,
  }
}

function refresher(answer: () => Promise<{
  accessToken: string
  refreshToken: string | null
  expiresInSeconds: number
  scopes: string[]
}>): OAuthRefresher & { calls: number } {
  const stub = {
    calls: 0,
    refresh(_token: string) {
      stub.calls += 1
      return answer()
    },
  }
  return stub
}

describe("TokenSource", () => {
  it("reuses a cached access token outside the skew window", async () => {
    const oauth = refresher(async () => {
      throw new Error("must not refresh")
    })
    const { source } = await makeSource(stored(), oauth)
    expect(await source.accessToken()).toBe("access-cached")
    expect(oauth.calls).toBe(0)
  })

  it("keeps a cached legacy (unmarked) grant usable when Web is unconfigured (#288)", async () => {
    const oauth = refresher(async () => {
      throw new Error("cached token must not refresh")
    })
    const { source } = await makeSource(stored(), oauth, false)
    expect(await source.accessToken()).toBe("access-cached")
    expect(oauth.calls).toBe(0)
  })

  it("fails not_configured without a token call when a legacy grant must refresh but Web is unconfigured", async () => {
    const oauth = refresher(async () => {
      throw new Error("must not refresh")
    })
    const { source, store } = await makeSource(stored({ accessExpiresAt: NOW }), oauth, false)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "not_configured" })
    expect(oauth.calls).toBe(0)
    // The stored grant stays untouched so restoring the client revives it.
    expect((await store.load())?.needsAuth).toBe(false)
  })

  it("keeps a cached Desktop grant usable when Web is unconfigured", async () => {
    const oauth = refresher(async () => {
      throw new Error("cached token must not refresh")
    })
    const { source } = await makeSource(stored({ client: "desktop" }), oauth, false)
    expect(await source.accessToken()).toBe("access-cached")
    expect(oauth.calls).toBe(0)
  })

  it("refuses a cached Desktop grant when its bound OAuth client is absent", async () => {
    const oauth = refresher(async () => {
      throw new Error("must not refresh")
    })
    const { source } = await makeSource(stored({ client: "desktop" }), oauth, true, false)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "not_configured" })
    const apiCalls: string[] = []
    const gmail = new GmailApi(new GoogleApiClient({
      fetch: async (url) => {
        apiCalls.push(String(url))
        return new Response("{}")
      },
    }))
    const call = gmailCall({
      tokens: source,
      gmail,
      config: { allowDirectSend: false, defaultTimeZone: "UTC" },
    })
    await expect(call("search_emails", { query: "inbox" })).resolves.toMatchObject({
      isError: true,
      text: expect.stringContaining("not_configured"),
    })
    expect(oauth.calls).toBe(0)
    expect(apiCalls).toEqual([])
  })

  it("refreshes inside the skew window and persists the new expiry", async () => {
    const oauth = refresher(async () => ({
      accessToken: "access-2",
      refreshToken: null,
      expiresInSeconds: 3600,
      scopes: [...GOOGLE_SCOPES],
    }))
    const { source, store } = await makeSource(
      stored({ accessExpiresAt: NOW + 30_000 }),
      oauth,
    )
    expect(await source.accessToken()).toBe("access-2")
    expect(oauth.calls).toBe(1)
    const saved = await store.load()
    expect(saved?.accessToken).toBe("access-2")
    expect(saved?.accessExpiresAt).toBe(NOW + 3600_000)
    expect(saved?.refreshToken).toBe("refresh-1")
  })

  it("refreshes an imported grant with the Desktop client", async () => {
    const seen: Array<string | undefined> = []
    const oauth: OAuthRefresher = {
      refresh: async (_token, client) => {
        seen.push(client)
        return {
          accessToken: "access-2",
          refreshToken: null,
          expiresInSeconds: 3600,
          scopes: [...GOOGLE_SCOPES],
        }
      },
    }
    const { source } = await makeSource(
      stored({ client: "desktop", accessExpiresAt: NOW }),
      oauth,
      false,
    )
    expect(await source.accessToken()).toBe("access-2")
    expect(seen).toEqual(["desktop"])
  })

  it("keeps not_configured instead of hiding it behind unavailable", async () => {
    const oauth = refresher(async () => {
      throw new GoogleError("not_configured", "The Google OAuth client is not configured")
    })
    const { source } = await makeSource(stored({ accessExpiresAt: NOW }), oauth)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "not_configured" })
  })

  it("shares one refresh between concurrent callers (single flight)", async () => {
    let release: (() => void) | undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const oauth = refresher(async () => {
      await gate
      return {
        accessToken: "access-2",
        refreshToken: null,
        expiresInSeconds: 3600,
        scopes: [...GOOGLE_SCOPES],
      }
    })
    const { source } = await makeSource(stored({ accessExpiresAt: NOW }), oauth)
    const first = source.accessToken()
    const second = source.accessToken()
    release?.()
    expect(await Promise.all([first, second])).toEqual(["access-2", "access-2"])
    expect(oauth.calls).toBe(1)
  })

  it.each(["success", "invalid_grant", "missing_scope"] as const)(
    "discards a stale refresh (%s) across disconnect and reconnect",
    async (outcome) => {
      let release!: () => void
      let entered!: () => void
      const gate = new Promise<void>((resolve) => { release = resolve })
      const started = new Promise<void>((resolve) => { entered = resolve })
      const oauth = refresher(async () => {
        entered()
        await gate
        if (outcome === "invalid_grant") throw new GoogleError("invalid_grant", "fixed")
        return {
          accessToken: "stale-access",
          refreshToken: "stale-refresh",
          expiresInSeconds: 3600,
          scopes: outcome === "missing_scope" ? ["gmail.modify"] : [...GOOGLE_SCOPES],
        }
      })
      const { source, store } = await makeSource(stored({ accessExpiresAt: NOW }), oauth)
      const pending = source.accessToken()
      await started
      const rejected = expect(pending).rejects.toMatchObject({ code: "unavailable" })
      await store.delete()
      await store.save(stored({
        account: "new@example.com",
        refreshToken: "new-refresh",
        accessToken: "new-access",
      }))
      expect(await source.accessToken()).toBe("new-access")
      release()
      await rejected
      expect(await store.load()).toMatchObject({
        account: "new@example.com",
        refreshToken: "new-refresh",
        accessToken: "new-access",
        needsAuth: false,
      })
    },
  )

  it("does not send a cached grant to a different configured OAuth client", async () => {
    const oauth = refresher(async () => { throw new Error("must not refresh") })
    const { store } = await makeSource(stored({ oauthClientId: "previous-client" }), oauth)
    const source = new TokenSource({ store, oauth, clientIds: { web: "new-client" }, now: () => NOW })
    await expect(source.accessToken()).rejects.toMatchObject({ code: "needs_auth" })
    expect(oauth.calls).toBe(0)
  })

  it("persists needs_auth on invalid_grant", async () => {
    const oauth = refresher(async () => {
      throw new GoogleError("invalid_grant", "fixed")
    })
    const { source, store } = await makeSource(stored({ accessExpiresAt: NOW }), oauth)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "needs_auth" })
    expect((await store.load())?.needsAuth).toBe(true)
  })

  it("stays unavailable on a network/5xx error without persisting needs_auth", async () => {
    const oauth = refresher(async () => {
      throw new GoogleError("unavailable", "fixed")
    })
    const { source, store } = await makeSource(stored({ accessExpiresAt: NOW }), oauth)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "unavailable" })
    const saved = await store.load()
    expect(saved?.needsAuth).toBe(false)
    expect(saved?.refreshToken).toBe("refresh-1")
  })

  it("refuses a stored grant that misses a required scope without any call", async () => {
    const oauth = refresher(async () => {
      throw new Error("must not refresh")
    })
    const { source, store } = await makeSource(stored({ scopes: ["gmail.modify"] }), oauth)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "needs_auth" })
    expect(oauth.calls).toBe(0)
    expect((await store.load())?.needsAuth).toBe(true)
  })

  it("persists needs_auth when the refresh answer narrows the scopes", async () => {
    const oauth = refresher(async () => ({
      accessToken: "access-2",
      refreshToken: null,
      expiresInSeconds: 3600,
      scopes: ["https://www.googleapis.com/auth/gmail.modify"],
    }))
    const { source, store } = await makeSource(stored({ accessExpiresAt: NOW }), oauth)
    await expect(source.accessToken()).rejects.toMatchObject({ code: "needs_auth" })
    expect((await store.load())?.needsAuth).toBe(true)
  })
})
