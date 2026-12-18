import { spawnSync } from "node:child_process"
import { randomBytes } from "node:crypto"
import { mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterAll, describe, expect, it } from "vitest"
import { TokenStore } from "../src/auth/token-store"

/**
 * The entrypoint must refuse to start when the token store cannot be read: a
 * wrong key or a corrupt file would otherwise look like "disconnected" later.
 * Runs the real entrypoint in a child process; the failure path exits before
 * the HTTP listener.
 */
const dir = mkdtempSync(join(tmpdir(), "google-boot-"))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

const TSX = join(import.meta.dirname, "..", "node_modules", ".bin", "tsx")
const ENTRY = join(import.meta.dirname, "..", "src", "index.ts")
const KEY = randomBytes(32)

function boot(tokenFile: string, key: Buffer) {
  return spawnSync(TSX, [ENTRY], {
    encoding: "utf8",
    timeout: 30_000,
    env: {
      PATH: process.env.PATH,
      HOME: process.env.HOME,
      NODE_ENV: "test",
      GOOGLE_TOKEN_KEY: key.toString("base64"),
      GOOGLE_INTERNAL_TOKEN: "internal-token-0123456789abcdef0123456789",
      GMAIL_MCP_TOKEN: "gmail-mcp-token-0123456789abcdef0123456789",
      CALENDAR_MCP_TOKEN: "calendar-mcp-token-0123456789abcdef012345",
      GOOGLE_CLIENT_ID: "client-id",
      GOOGLE_CLIENT_SECRET: "client-secret",
      GOOGLE_ALLOWED_ORIGINS: "https://chat.example.com",
      GOOGLE_TOKEN_FILE: tokenFile,
    },
  })
}

async function seed(tokens: boolean): Promise<string> {
  const file = join(dir, `tokens-${tokens ? "seeded" : "corrupt"}.json`)
  if (tokens) {
    await new TokenStore({ file, key: KEY }).save({
      refreshToken: "refresh-1",
      accessToken: null,
      accessExpiresAt: null,
      scopes: [],
      account: null,
      needsAuth: false,
      updatedAt: 0,
    })
  } else {
    writeFileSync(file, "not a token envelope")
  }
  return file
}

describe("entrypoint boot check", () => {
  it("exits non-zero on a wrong token key without echoing key material", async () => {
    const file = await seed(true)
    const wrong = randomBytes(32)
    const result = boot(file, wrong)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("token store unreadable")
    expect(result.stderr).not.toContain(wrong.toString("base64"))
    expect(result.stderr).not.toContain(KEY.toString("base64"))
  })

  it("exits non-zero on a corrupt token file", async () => {
    const result = boot(await seed(false), KEY)
    expect(result.status).toBe(1)
    expect(result.stderr).toContain("token store unreadable")
  })
})
