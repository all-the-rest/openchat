#!/usr/bin/env -S tsx
import { readFileSync } from "node:fs"
import { pathToFileURL } from "node:url"
import type { FetchLike } from "../auth/oauth"
import { DEFAULT_CONSENT_FILE, runConsent } from "./consent"

/**
 * Command-line wrapper of the owner-machine consent (#106 slice C): argument
 * parsing, Desktop-client credentials and the process entry. The flow itself
 * lives in `consent.ts`; this file never prints a token either.
 */
export interface ConsentClient {
  clientId: string
  clientSecret: string
}

function readClientJson(file: string): ConsentClient {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(file, "utf8")) as unknown
  } catch {
    throw new Error(`${file} is not valid JSON`)
  }
  const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
  const section = (record.installed ?? record.web) as Record<string, unknown> | undefined
  const clientId = typeof section?.client_id === "string" ? section.client_id.trim() : ""
  const clientSecret = typeof section?.client_secret === "string" ? section.client_secret.trim() : ""
  if (clientId.length === 0 || clientSecret.length === 0) {
    throw new Error(`${file} has no installed client_id/client_secret`)
  }
  return { clientId, clientSecret }
}

/** Desktop credentials from the env pair or the downloaded client JSON. */
export function loadConsentClient(
  env: Record<string, string | undefined>,
  clientFile?: string,
): ConsentClient {
  const id = env.GOOGLE_DESKTOP_CLIENT_ID?.trim() ?? ""
  const secret = env.GOOGLE_DESKTOP_CLIENT_SECRET?.trim() ?? ""
  if (clientFile !== undefined) {
    if (id.length > 0 || secret.length > 0) {
      throw new Error(
        "use either --client-file or GOOGLE_DESKTOP_CLIENT_ID/GOOGLE_DESKTOP_CLIENT_SECRET",
      )
    }
    return readClientJson(clientFile)
  }
  if (id.length === 0 && secret.length === 0) {
    throw new Error(
      "GOOGLE_DESKTOP_CLIENT_ID and GOOGLE_DESKTOP_CLIENT_SECRET are required (or --client-file)",
    )
  }
  if (id.length === 0 || secret.length === 0) {
    throw new Error("GOOGLE_DESKTOP_CLIENT_ID and GOOGLE_DESKTOP_CLIENT_SECRET are required together")
  }
  return { clientId: id, clientSecret: secret }
}

export interface ConsentArgs {
  outFile: string
  clientFile?: string
  force: boolean
  help: boolean
}

const CONSENT_USAGE = [
  "google-consent - Google Desktop-client consent for the CLI fallback",
  "",
  "Usage: google-consent [--out <file>] [--client-file <json>] [--force]",
  "",
  "Options:",
  `  --out <file>         0600 token file to write (default ${DEFAULT_CONSENT_FILE})`,
  "  --client-file <json> downloaded Desktop OAuth client JSON",
  "  --force              overwrite an existing output file",
  "",
  "Credentials: --client-file, or GOOGLE_DESKTOP_CLIENT_ID and",
  "GOOGLE_DESKTOP_CLIENT_SECRET. The refresh token is written to the file",
  "only; import it with `google-cli import --stdin` in the service container.",
].join("\n")

export function parseConsentArgs(argv: string[]): ConsentArgs {
  const parsed: ConsentArgs = { outFile: DEFAULT_CONSENT_FILE, force: false, help: false }
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index] ?? ""
    if (arg === "--help" || arg === "-h") parsed.help = true
    else if (arg === "--force") parsed.force = true
    else if (arg === "--out" || arg === "--client-file") {
      const value = argv[index + 1]
      if (value === undefined || value.length === 0) throw new Error(`${arg} needs a value`)
      if (arg === "--out") parsed.outFile = value
      else parsed.clientFile = value
      index += 1
    } else {
      // Never echo the argument: it could be a token pasted into the wrong slot.
      throw new Error("unknown argument")
    }
  }
  return parsed
}

export interface ConsentCliIo {
  env: Record<string, string | undefined>
  stdout: (line: string) => void
  stderr: (line: string) => void
  fetch?: FetchLike
  openBrowser?: (url: string) => void
  timeoutMs?: number
}

export async function runConsentCli(argv: string[], io: ConsentCliIo): Promise<number> {
  let args: ConsentArgs
  try {
    args = parseConsentArgs(argv)
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : "invalid arguments")
    return 2
  }
  if (args.help) {
    io.stdout(CONSENT_USAGE)
    return 0
  }
  let client: ConsentClient
  try {
    client = loadConsentClient(io.env, args.clientFile)
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : "missing credentials")
    return 1
  }
  try {
    const result = await runConsent({
      ...client,
      outFile: args.outFile,
      force: args.force,
      fetch: io.fetch,
      openBrowser: io.openBrowser,
      log: io.stdout,
      timeoutMs: io.timeoutMs,
    })
    io.stdout(`Consent complete for ${result.scopes.length} scope(s).`)
    return 0
  } catch (error) {
    io.stderr(error instanceof Error ? error.message : "consent failed")
    return 1
  }
}

if (process.argv[1] !== undefined && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const code = await runConsentCli(process.argv.slice(2), {
    env: process.env,
    stdout: (line) => console.log(line),
    stderr: (line) => console.error(line),
  })
  process.exitCode = code
}
