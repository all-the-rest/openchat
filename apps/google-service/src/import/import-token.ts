import { randomBytes } from "node:crypto"
import { chmod, mkdir, open, readFile, rename, unlink, link } from "node:fs/promises"
import { dirname } from "node:path"
import { constantTimeTokenEqual } from "../constant-time"

/**
 * Single-use import token of the CLI fallback (#106 slice C, decision 8).
 *
 * The web callback is the primary consent path; an instance without a
 * reachable public callback consents on the owner's machine and imports the
 * refresh token over the internal API instead. The import route is protected
 * by this second, short-lived bearer:
 *
 * - `mint()` creates a 256-bit token and writes `{version, token, expiresAt}`
 *   to a `0600` file on the `google-data` volume (atomic temp + rename). The
 *   value is never printed: the CLI reads the file back itself.
 * - 10-minute TTL, checked against the injected clock.
 * - `consume()` claims the file by an atomic rename first, so two parallel
 *   requests can never both redeem it; the comparison is constant-time and
 *   the claimed file is always removed, before the caller stores anything.
 * - A wrong token restores the claim (no clobber of a newer mint) instead of
 *   burning the pending import; an expired or malformed one is dropped.
 */
export const IMPORT_TOKEN_TTL_MS = 10 * 60_000

const TOKEN_BYTES = 32
const FILE_MODE = 0o600
const DIRECTORY_MODE = 0o700
const VERSION = 1
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/
const MAX_FILE_CHARS = 1024

export interface PendingImportToken {
  version: 1
  token: string
  expiresAt: number
}

/** `ok` only for a live, matching token; both other words are fixed. */
export type ImportTokenOutcome = "ok" | "expired" | "invalid"

function malformed(): Error {
  return new Error("the import token file is malformed")
}

/** Strict reader; a refusal never quotes the file's content. */
export function parsePendingImportToken(text: string): PendingImportToken {
  if (text.length === 0 || text.length > MAX_FILE_CHARS) throw malformed()
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch {
    throw malformed()
  }
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null
  if (record === null || record.version !== VERSION) throw malformed()
  if (typeof record.token !== "string" || !TOKEN_PATTERN.test(record.token)) throw malformed()
  if (typeof record.expiresAt !== "number" || !Number.isFinite(record.expiresAt)) throw malformed()
  return { version: VERSION, token: record.token, expiresAt: record.expiresAt }
}

export interface ImportTokenStoreOptions {
  file: string
  now?: () => number
}

export class ImportTokenStore {
  private readonly file: string
  private readonly now: () => number

  constructor(options: ImportTokenStoreOptions) {
    this.file = options.file
    this.now = options.now ?? (() => Date.now())
  }

  /** Mints and persists a token; returns it for tests, never for printing. */
  async mint(): Promise<PendingImportToken> {
    const pending: PendingImportToken = {
      version: VERSION,
      token: randomBytes(TOKEN_BYTES).toString("base64url"),
      expiresAt: this.now() + IMPORT_TOKEN_TTL_MS,
    }
    const directory = dirname(this.file)
    await mkdir(directory, { recursive: true, mode: DIRECTORY_MODE })
    const tmp = `${this.file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
    try {
      const handle = await open(tmp, "wx", FILE_MODE)
      try {
        await handle.writeFile(`${JSON.stringify(pending)}\n`, "utf8")
        await handle.sync()
      } finally {
        await handle.close()
      }
      await chmod(tmp, FILE_MODE)
      await rename(tmp, this.file)
      await chmod(this.file, FILE_MODE)
    } catch (error) {
      await unlink(tmp).catch(() => undefined)
      throw error
    }
    return pending
  }

  /** Reads the pending token (CLI side); `null` when none is minted. */
  async read(): Promise<PendingImportToken | null> {
    let text: string
    try {
      text = await readFile(this.file, "utf8")
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
      throw new Error("the import token file cannot be read")
    }
    return parsePendingImportToken(text)
  }

  /**
   * Redeems `presented` once. The file is claimed by rename before any
   * comparison, so a replay (even parallel) finds nothing to claim.
   */
  async consume(presented: string): Promise<ImportTokenOutcome> {
    const claimed = `${this.file}.${process.pid}.${randomBytes(6).toString("hex")}.claim`
    try {
      await rename(this.file, claimed)
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return "invalid"
      throw new Error("the import token file cannot be read")
    }
    let pending: PendingImportToken
    try {
      pending = parsePendingImportToken(await readFile(claimed, "utf8"))
    } catch {
      await unlink(claimed).catch(() => undefined)
      return "invalid"
    }
    if (!constantTimeTokenEqual(presented, pending.token)) {
      // Not a redemption: put it back for the real operator. `link` cannot
      // clobber a token minted meanwhile; the claim is dropped either way.
      await link(claimed, this.file).catch(() => undefined)
      await unlink(claimed).catch(() => undefined)
      return "invalid"
    }
    await unlink(claimed).catch(() => undefined)
    return this.now() >= pending.expiresAt ? "expired" : "ok"
  }
}
