import { symlinkSync, writeFileSync } from "node:fs"
import { mkdtemp, rm } from "node:fs/promises"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import {
  ACCOUNT_STORE_FILE,
  AccountStoreError,
  createAccountStore,
  hashInviteToken,
} from "../src/account-store"

/**
 * Corruption cases that must stop the boot instead of reading as an empty
 * store (which would bootstrap a fresh admin over the real data). Split from
 * `account-store.test.ts` to keep both files under the length ceiling.
 */
const dirs: string[] = []
async function directory(): Promise<string> {
  const dir = await mkdtemp(join(tmpdir(), "openchat-account-store-corrupt-"))
  dirs.push(dir)
  return dir
}
afterEach(async () => {
  for (const dir of dirs.splice(0)) await rm(dir, { recursive: true, force: true })
})

function storeFile(dir: string): string {
  return join(dir, ACCOUNT_STORE_FILE)
}

function codeOf(run: () => unknown): string | undefined {
  try {
    run()
  } catch (error) {
    return error instanceof AccountStoreError ? error.code : undefined
  }
  return undefined
}

describe("account store corruption", () => {
  it.skipIf(process.platform === "win32")(
    "treats a dangling store symlink as corruption, not as an empty store",
    async () => {
      const dir = await directory()
      symlinkSync(join(dir, "missing.json"), storeFile(dir))

      // A read would answer ENOENT and bootstrap a fresh admin over the link.
      expect(codeOf(() => createAccountStore({ dir }))).toBe("account_store_corrupt")
    },
  )

  it("refuses duplicate invite hashes and half-used invite rows", async () => {
    const dir = await directory()
    const now = new Date().toISOString()
    const invite = {
      tokenHash: hashInviteToken("one-time-invite-token"),
      role: "user",
      expiresAt: now,
      createdBy: "u_aaaaaaaa",
    }
    writeFileSync(
      storeFile(dir),
      JSON.stringify({ version: 1, users: [], invites: [invite, { ...invite }] }),
    )
    expect(() => createAccountStore({ dir })).toThrow(/invite/)

    // usedAt without usedBy is a half-applied acceptance, not a state.
    writeFileSync(
      storeFile(dir),
      JSON.stringify({ version: 1, users: [], invites: [{ ...invite, usedAt: now }] }),
    )
    expect(() => createAccountStore({ dir })).toThrow(/invite/)
  })
})
