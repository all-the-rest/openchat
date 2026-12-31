#!/usr/bin/env -S tsx
import { pathToFileURL } from "node:url"
import { IMPORT_TOKEN_TTL_MS, ImportTokenStore } from "../import/import-token"
import { resolveImportTokenFile } from "../paths"

/**
 * Service-local CLI of the Google service (#106 slice C, decision 8).
 *
 *   google-cli mint-import-token
 *   google-cli import --stdin
 *
 * `mint-import-token` asks the running service to mint its generation-bound
 * single-use import token in its 0600 file and prints no value. `import --stdin` reads the owner-machine
 * consent JSON from stdin and posts exactly `{refreshToken}` to the internal
 * import route of the running service - the service stays the single writer
 * of the token store. The CLI never prints a token: neither the refresh token
 * nor the import token ever reaches stdout, stderr or a log line.
 */
export const MAX_STDIN_CHARS = 64 * 1024

export type FetchLike = (input: string | URL | Request, init?: RequestInit) => Promise<Response>

export interface CliIo {
  env: Record<string, string | undefined>
  readStdin: () => Promise<string>
  stdout: (line: string) => void
  stderr: (line: string) => void
  fetch?: FetchLike
  now?: () => number
}

const USAGE = [
  "google-cli - Google service administration",
  "",
  "Commands:",
  "  mint-import-token   create a single-use import token (10 minutes, value not printed)",
  "  import --stdin      import a consent JSON file read from stdin",
  "",
  "The import token file and the token store live on the google-data volume.",
].join("\n")

const MIN_REFRESH_TOKEN_LENGTH = 10
const MAX_REFRESH_TOKEN_LENGTH = 4096
const BAD_CHARS = /[\s\u0000-\u001f\u007f]/

/** Reads only the fields the service needs; refuses anything malformed. */
export function parseConsentInput(text: string): { refreshToken: string } {
  if (text.length === 0) throw new Error("stdin is empty; pipe the consent JSON file")
  if (text.length > MAX_STDIN_CHARS) throw new Error("stdin is too large")
  let raw: unknown
  try {
    raw = JSON.parse(text) as unknown
  } catch {
    throw new Error("stdin is not JSON; pipe the consent JSON file")
  }
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : null
  const value = record?.refreshToken
  if (typeof value !== "string") throw new Error("the consent JSON has no refreshToken")
  const refreshToken = value.trim()
  if (
    refreshToken.length < MIN_REFRESH_TOKEN_LENGTH ||
    refreshToken.length > MAX_REFRESH_TOKEN_LENGTH ||
    BAD_CHARS.test(refreshToken)
  ) {
    throw new Error("the consent JSON has no valid refreshToken")
  }
  return { refreshToken }
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : "the command failed"
}

async function mintImportToken(io: CliIo): Promise<number> {
  const internalToken = io.env.GOOGLE_INTERNAL_TOKEN?.trim() ?? ""
  if (internalToken.length < 32) {
    io.stderr("GOOGLE_INTERNAL_TOKEN is required")
    return 1
  }
  const port = io.env.GOOGLE_INTERNAL_PORT?.trim() || "8805"
  const fetchImpl = io.fetch ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`http://127.0.0.1:${port}/internal/google/import-token`, {
      method: "POST",
      headers: { authorization: `Bearer ${internalToken}`, "content-type": "application/json" },
      body: "{}",
    })
  } catch {
    io.stderr("the Google service is not reachable")
    return 1
  }
  if (!response.ok) {
    io.stderr(`mint failed (${response.status})`)
    return 1
  }
  io.stdout(
    `import token minted; valid for ${IMPORT_TOKEN_TTL_MS / 60_000} minutes (the value stays in the token file)`,
  )
  return 0
}

async function importFromStdin(args: string[], io: CliIo): Promise<number> {
  if (args.length !== 1 || args[0] !== "--stdin") {
    io.stderr("usage: google-cli import --stdin")
    return 2
  }
  let input: { refreshToken: string }
  try {
    input = parseConsentInput(await io.readStdin())
  } catch (error) {
    io.stderr(errorText(error))
    return 1
  }
  const internalToken = io.env.GOOGLE_INTERNAL_TOKEN?.trim() ?? ""
  if (internalToken.length < 32) {
    io.stderr("GOOGLE_INTERNAL_TOKEN is required")
    return 1
  }
  const store = new ImportTokenStore({ file: resolveImportTokenFile(io.env), now: io.now })
  const pending = await store.read().catch(() => null)
  if (pending === null) {
    io.stderr("no pending import token; run mint-import-token first")
    return 1
  }
  const port = io.env.GOOGLE_INTERNAL_PORT?.trim() || "8805"
  const fetchImpl = io.fetch ?? fetch
  let response: Response
  try {
    response = await fetchImpl(`http://127.0.0.1:${port}/internal/google/import`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${internalToken}`,
        "x-import-token": pending.token,
        "content-type": "application/json",
      },
      body: JSON.stringify(input),
    })
  } catch {
    io.stderr("the Google service is not reachable")
    return 1
  }
  if (!response.ok) {
    // Only the fixed error code crosses; the service never sends upstream text.
    let code = ""
    try {
      const body = (await response.json()) as { error?: { code?: unknown } }
      if (typeof body.error?.code === "string") code = body.error.code.slice(0, 64)
    } catch {
      // A non-JSON answer keeps the status only.
    }
    io.stderr(`import failed (${response.status}${code.length > 0 ? ` ${code}` : ""})`)
    return 1
  }
  io.stdout("google import completed")
  return 0
}

export async function runCli(argv: string[], io: CliIo): Promise<number> {
  const [command, ...args] = argv
  if (command === undefined || command === "help" || command === "--help" || command === "-h") {
    io.stdout(USAGE)
    return 0
  }
  if (command === "mint-import-token") return mintImportToken(io)
  if (command === "import") return importFromStdin(args, io)
  // Never echo the argument: it could be a token pasted into the wrong slot.
  io.stderr("unknown command")
  io.stderr(USAGE)
  return 2
}

async function readStdinBounded(): Promise<string> {
  const chunks: Buffer[] = []
  let size = 0
  for await (const chunk of process.stdin) {
    const buffer = chunk as Buffer
    size += buffer.length
    if (size > MAX_STDIN_CHARS) throw new Error("stdin is too large")
    chunks.push(buffer)
  }
  return Buffer.concat(chunks).toString("utf8")
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await runCli(process.argv.slice(2), {
    env: process.env,
    readStdin: readStdinBounded,
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  })
  process.exitCode = code
}
