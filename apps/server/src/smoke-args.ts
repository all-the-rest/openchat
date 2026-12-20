/**
 * CLI surface of the smoke tool: argument parsing and the exit-code contract.
 * The checks themselves live in `smoke.ts`; this module never touches the
 * network on import.
 */

import { DEFAULT_STREAM_MS, DEFAULT_USER, messageOf, runSmoke } from "./smoke"

const PASSWORD_ARGV_ERROR =
  "--password is not accepted (it is visible in the process list); set OPENCHAT_PASSWORD instead"

function positiveInt(raw: string, name: string, minimum: number): number {
  if (raw.trim().length === 0) throw new Error(`${name} requires a value`)
  const value = Number(raw)
  if (!Number.isInteger(value) || value < minimum) {
    throw new Error(`${name} must be an integer >= ${minimum}`)
  }
  return value
}

function isLoopback(url: string): boolean {
  try {
    const host = new URL(url).hostname.replace(/^\[|\]$/g, "")
    return host === "localhost" || host === "127.0.0.1" || host === "::1"
  } catch {
    return false
  }
}

/** Normalises like the boot does: concrete origin, no trailing slash/query/hash. */
function normalizeUrl(raw: string): string {
  try {
    const url = new URL(raw)
    const path = url.pathname.replace(/\/+$/, "")
    return path.length > 0 ? `${url.origin}${path}` : url.origin
  } catch {
    return raw.replace(/\/+$/, "")
  }
}

export interface SmokeArgs {
  url: string
  password: string
  user: string
  streamMs: number
  heartbeatMs: number
  requireLive: boolean
  /** `AUTH_MODE=header`: no password form; report the gate's authMode. */
  headerMode: boolean
  forbidden: string[]
}

/**
 * Argument parser for the CLI. Kept here so the smoke tool has one tested
 * surface and no hidden `process.argv` reads.
 */
export function parseSmokeArgs(
  argv: string[],
  env: Record<string, string | undefined> = {},
): SmokeArgs {
  // Basic mode logs in with OPENCHAT_USER; session mode with the admin email.
  // Empty means unset (`||`): the env examples export the key empty. The
  // session default mirrors the server's derived identity (env-accounts.ts):
  // `${OPENCHAT_USER}@localhost`, never the bare user name.
  const basic = env.AUTH_MODE === "basic"
  // Header mode has no password: the Authentik gate owns the browser identity.
  const headerMode = env.AUTH_MODE === "header"
  const user = env.OPENCHAT_USER || DEFAULT_USER
  const args: SmokeArgs = {
    url: env.OPENCHAT_SMOKE_URL ?? "",
    password: env.OPENCHAT_PASSWORD ?? "",
    user: basic ? user : env.OPENCHAT_ADMIN_EMAIL || `${user}@localhost`,
    streamMs: env.SMOKE_STREAM_MS
      ? positiveInt(env.SMOKE_STREAM_MS, "SMOKE_STREAM_MS", 1)
      : DEFAULT_STREAM_MS,
    heartbeatMs: env.SMOKE_HEARTBEAT_MS
      ? positiveInt(env.SMOKE_HEARTBEAT_MS, "SMOKE_HEARTBEAT_MS", 0)
      : 0,
    requireLive: true,
    headerMode,
    forbidden: [],
  }
  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index]
    const value = () => argv[index + 1] ?? ""
    switch (argument) {
      // npm and pnpm both leave a bare `--` in argv depending on the call.
      case "--":
        break
      case "--url":
        args.url = value()
        index += 1
        break
      case "--password":
        // argv is world-readable in /proc and in shell history.
        throw new Error(PASSWORD_ARGV_ERROR)
      case "--user":
        args.user = value()
        index += 1
        break
      case "--stream-ms":
        args.streamMs = positiveInt(value(), "--stream-ms", 1)
        index += 1
        break
      case "--heartbeat-ms":
        args.heartbeatMs = positiveInt(value(), "--heartbeat-ms", 0)
        index += 1
        break
      case "--allow-fake":
        args.requireLive = false
        break
      case "--forbid":
        args.forbidden.push(value())
        index += 1
        break
      default: {
        // `--password=secret` is the same mistake as `--password secret`, and
        // an unknown argument may carry a secret after `=`: echo the flag
        // name only, never the value.
        const text = argument ?? ""
        if (text.startsWith("--password=")) throw new Error(PASSWORD_ARGV_ERROR)
        throw new Error(`Unknown argument: ${text.split("=")[0]}`)
      }
    }
  }
  return args
}

export interface CliDeps {
  fetchImpl?: typeof fetch
  log?: (line: string) => void
}

/**
 * Operator entry point. Returns the process exit code instead of exiting, so a
 * test can assert it: 0 pass, 1 a check failed, 2 usage error.
 */
export async function runCli(
  argv: string[],
  env: Record<string, string | undefined>,
  deps: CliDeps = {},
): Promise<number> {
  const log = deps.log ?? ((line: string) => console.log(line))
  let args: SmokeArgs
  try {
    args = parseSmokeArgs(argv, env)
  } catch (failure) {
    log(`error: ${messageOf(failure)}`)
    return 2
  }
  if (!args.url) {
    log("error: missing --url (or OPENCHAT_SMOKE_URL)")
    return 2
  }
  if (!args.headerMode && !args.password) {
    log("error: missing OPENCHAT_PASSWORD")
    return 2
  }
  if (!args.headerMode && args.url.startsWith("http://") && !isLoopback(args.url)) {
    log("warning: plain http to a non-loopback host sends the password in clear text")
  }

  const forbidden = [...args.forbidden]
  if (env.OPENCODE_PASSWORD) forbidden.push(env.OPENCODE_PASSWORD)
  if (env.OPENCODE_URL) forbidden.push(normalizeUrl(env.OPENCODE_URL))
  if (env.HANS_PASSWORD) forbidden.push(env.HANS_PASSWORD)
  if (env.HANS_URL) forbidden.push(normalizeUrl(env.HANS_URL))

  const result = await runSmoke({
    baseUrl: args.url,
    password: args.password,
    user: args.user,
    streamMs: args.streamMs,
    heartbeatMs: args.heartbeatMs,
    requireLive: args.requireLive,
    headerMode: args.headerMode,
    forbidden,
    fetchImpl: deps.fetchImpl,
  })

  for (const entry of result.checks) {
    log(`${entry.ok ? "ok  " : "FAIL"} ${entry.name}: ${entry.detail}`)
  }
  log(result.failed === 0 ? "smoke: PASS" : `smoke: FAIL (${result.failed})`)
  return result.failed === 0 ? 0 : 1
}
