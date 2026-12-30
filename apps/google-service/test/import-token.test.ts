import { mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  IMPORT_TOKEN_TTL_MS,
  ImportTokenStore,
  parsePendingImportToken,
} from "../src/import/import-token"

const dirs: string[] = []
afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true })
})

function tempStore(clock = { value: 1_700_000_000_000 }): {
  store: ImportTokenStore
  file: string
  clock: { value: number }
} {
  const dir = mkdtempSync(join(tmpdir(), "google-import-token-"))
  dirs.push(dir)
  const file = join(dir, "data", "import-token.json")
  const store = new ImportTokenStore({ file, now: () => clock.value })
  return { store, file, clock }
}

describe("ImportTokenStore", () => {
  it("mints a 256-bit token into a 0600 file and reads it back", async () => {
    const { store, file } = tempStore()
    const pending = await store.mint(0)
    expect(pending.token).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pending.expiresAt).toBe(1_700_000_000_000 + IMPORT_TOKEN_TTL_MS)
    expect(statSync(file).mode & 0o777).toBe(0o600)
    expect(await store.read()).toEqual(pending)
    expect(readFileSync(file, "utf8")).toContain(pending.token)
  })

  it("redeems once: a replay is invalid", async () => {
    const { store } = tempStore()
    const { token } = await store.mint(0)
    expect(await store.consume(token, 0)).toBe("ok")
    expect(await store.consume(token, 0)).toBe("invalid")
    expect(await store.read()).toBeNull()
  })

  it("refuses an expired token and drops it", async () => {
    const { store, clock } = tempStore()
    const { token } = await store.mint(0)
    clock.value += IMPORT_TOKEN_TTL_MS
    expect(await store.consume(token, 0)).toBe("expired")
    expect(await store.read()).toBeNull()
  })

  it("keeps the pending token after a wrong guess", async () => {
    const { store } = tempStore()
    const { token } = await store.mint(0)
    expect(await store.consume("wrong-token-0123456789abcdef0123456789abc", 0)).toBe("invalid")
    expect(await store.consume(token, 0)).toBe("ok")
  })

  it("redeems a token exactly once under parallel requests", async () => {
    const { store } = tempStore()
    const { token } = await store.mint(0)
    const outcomes = await Promise.all([store.consume(token, 0), store.consume(token, 0)])
    expect(outcomes.filter((outcome) => outcome === "ok")).toHaveLength(1)
    expect(outcomes.filter((outcome) => outcome === "invalid")).toHaveLength(1)
  })

  it("replaces an older pending token on a new mint", async () => {
    const { store } = tempStore()
    const first = await store.mint(0)
    const second = await store.mint(0)
    expect(await store.consume(first.token, 0)).toBe("invalid")
    expect(await store.consume(second.token, 0)).toBe("ok")
  })

  it("rejects a prior boot's token even when the generation number matches", async () => {
    const { store, file } = tempStore()
    const token = (await store.mint(0)).token
    const restarted = new ImportTokenStore({ file })
    expect(await restarted.consume(token, 0)).toBe("invalid")
    const fresh = await restarted.mint(0)
    expect(await restarted.consume(fresh.token, 0)).toBe("ok")
  })

  it("rejects prior generation without a new mint", async () => {
    const { store } = tempStore()
    const token = (await store.mint(0)).token
    expect(await store.consume(token, 1)).toBe("invalid")
    const fresh = await store.mint(1)
    expect(await store.consume(fresh.token, 1)).toBe("ok")
  })

  it("answers invalid for a missing or malformed file", async () => {
    const { store, file } = tempStore()
    expect(await store.consume("any-token-0123456789abcdef0123456789abcdef", 0)).toBe("invalid")
    mkdirSync(join(file, ".."), { recursive: true })
    for (const content of [
      "not json",
      "{}",
      JSON.stringify({ version: 2, token: "a".repeat(43), expiresAt: 1 }),
      JSON.stringify({ version: 1, token: "a".repeat(43), expiresAt: 1_800_000_000_000 }),
      JSON.stringify({ version: 1, token: "short", expiresAt: 1 }),
      JSON.stringify({ version: 1, token: "a".repeat(43), expiresAt: "soon" }),
    ]) {
      writeFileSync(file, content)
      expect(await store.consume("any-token-0123456789abcdef0123456789abcdef", 0)).toBe("invalid")
    }
  })

  it("never quotes the file content in a parse refusal", () => {
    const secret = "refresh-secret-value"
    const error = (() => {
      try {
        parsePendingImportToken(`{"version":1,"token":"${secret}"}`)
        return null
      } catch (caught) {
        return caught as Error
      }
    })()
    expect(error).toBeInstanceOf(Error)
    expect(error?.message).not.toContain(secret)
  })
})
