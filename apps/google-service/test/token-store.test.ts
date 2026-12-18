import { mkdtempSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync, mkdirSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { randomBytes } from "node:crypto"
import { afterEach, describe, expect, it } from "vitest"
import { TokenStore, type StoredTokens } from "../src/auth/token-store"
import { GoogleError } from "../src/errors"

const dirs: string[] = []
function tempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), "google-token-store-"))
  dirs.push(dir)
  return dir
}
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tokens(overrides: Partial<StoredTokens> = {}): StoredTokens {
  return {
    refreshToken: "refresh-secret-value",
    accessToken: "access-secret-value",
    accessExpiresAt: 1_700_000_100_000,
    scopes: ["gmail.modify"],
    account: "owner@example.com",
    needsAuth: false,
    updatedAt: 0,
    ...overrides,
  }
}

function makeStore(dir: string, key = randomBytes(32)): TokenStore {
  return new TokenStore({ file: join(dir, "data", "tokens.json"), key, now: () => 42 })
}

describe("TokenStore", () => {
  it("round-trips the token record through the encrypted file", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await store.save(tokens())
    const loaded = await store.load()
    expect(loaded).toEqual(tokens({ updatedAt: 42 }))
  })

  it("round-trips the Desktop client marker and treats old records as web", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await store.save(tokens({ client: "desktop" }))
    expect((await store.load())?.client).toBe("desktop")
    await store.save(tokens())
    expect((await store.load())?.client).toBeUndefined()
  })

  it("answers null before the first connect", async () => {
    expect(await makeStore(tempDir()).load()).toBeNull()
  })

  it("writes the file 0600 and never stores plaintext", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await store.save(tokens())
    const file = join(dir, "data", "tokens.json")
    expect(statSync(file).mode & 0o777).toBe(0o600)
    const raw = readFileSync(file, "utf8")
    for (const secret of ["refresh-secret-value", "access-secret-value", "owner@example.com"]) {
      expect(raw).not.toContain(secret)
    }
  })

  it("fails closed on a wrong key without echoing a value", async () => {
    const dir = tempDir()
    await makeStore(dir).save(tokens())
    const wrong = makeStore(dir, randomBytes(32))
    const error = await wrong.load().catch((caught: unknown) => caught)
    expect(error).toBeInstanceOf(GoogleError)
    expect((error as GoogleError).code).toBe("unavailable")
    expect((error as Error).message).toContain("GOOGLE_TOKEN_KEY")
    expect((error as Error).message).not.toContain("refresh-secret-value")
  })

  it("fails closed on a malformed file (bad JSON, version or envelope)", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    const file = join(dir, "data", "tokens.json")
    mkdirSync(join(dir, "data"), { recursive: true })
    for (const content of [
      "not json",
      JSON.stringify({ version: 2, iv: "AA", tag: "AA", data: "AA" }),
      JSON.stringify({ version: 1, iv: "%%%", tag: "%%%", data: "" }),
    ]) {
      writeFileSync(file, content)
      const error = await store.load().catch((caught: unknown) => caught)
      expect(error).toBeInstanceOf(GoogleError)
    }
  })

  it("fails closed when the encrypted payload is tampered with", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await store.save(tokens())
    const file = join(dir, "data", "tokens.json")
    const envelope = JSON.parse(readFileSync(file, "utf8")) as Record<string, string>
    const data = Buffer.from(envelope.data ?? "", "base64")
    data[0] = (data[0] ?? 0) ^ 0xff
    envelope.data = data.toString("base64")
    writeFileSync(file, JSON.stringify(envelope))
    await expect(store.load()).rejects.toBeInstanceOf(GoogleError)
  })

  it("keeps only one complete file under concurrent writes (atomic rename)", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await Promise.all(
      Array.from({ length: 16 }, (_, index) =>
        store.save(tokens({ refreshToken: `refresh-${index}` })),
      ),
    )
    const loaded = await store.load()
    expect(loaded?.refreshToken).toMatch(/^refresh-\d+$/)
    expect(readdirSync(join(dir, "data"))).toEqual(["tokens.json"])
  })

  it("serializes update as a read-modify-write (single writer)", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await store.save(tokens({ account: "0" }))
    await Promise.all(
      Array.from({ length: 10 }, () =>
        store.update((current) => ({
          ...(current as StoredTokens),
          account: String(Number(current?.account) + 1),
        })),
      ),
    )
    expect((await store.load())?.account).toBe("10")
  })

  it("deletes the file and tolerates a missing one", async () => {
    const dir = tempDir()
    const store = makeStore(dir)
    await store.save(tokens())
    await store.delete()
    expect(await store.load()).toBeNull()
    await expect(store.delete()).resolves.toBeUndefined()
  })
})
