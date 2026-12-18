#!/usr/bin/env -S tsx
import { spawn } from "node:child_process"
import { randomBytes } from "node:crypto"
import { chmod, open, rename, stat, unlink } from "node:fs/promises"
import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"
import {
  GOOGLE_SCOPES,
  GOOGLE_TOKEN_URL,
  buildLoginUrl,
  type FetchLike,
} from "../auth/oauth"
import { pkceChallenge } from "../auth/state-store"
import { constantTimeTokenEqual } from "../constant-time"

/**
 * Owner-machine consent for the CLI fallback (#106 slice C, decision 8).
 *
 * Runs where the public BFF callback is not reachable, with a Google Desktop
 * OAuth client: a one-shot loopback listener on `127.0.0.1` (random port),
 * PKCE S256, `access_type=offline`, `prompt=consent`, a CSPRNG state that is
 * compared constant-time and accepted once. The code exchange uses the same
 * redirect URI and verifier; the refresh token is written to a `0600` file and
 * never to stdout, stderr, a log line or argv. The operator then imports that
 * file through `google-cli import --stdin` inside the service container.
 */
export const CONSENT_TIMEOUT_MS = 5 * 60_000
export const DEFAULT_CONSENT_FILE = "google-refresh-token.json"

const MAX_CODE_LENGTH = 4096
const MAX_TOKEN_RESPONSE_CHARS = 64 * 1024
const EXCHANGE_TIMEOUT_MS = 10_000
const STATE_BYTES = 32
const VERIFIER_BYTES = 32
const FILE_MODE = 0o600

/**
 * The redirect must be a bare `http://127.0.0.1:<port>/`: `0.0.0.0`, `[::]`,
 * `::1`, `localhost` and every non-loopback host are refused. Returns the
 * normalized origin.
 */
export function validateLoopbackRedirect(raw: string): string {
  let parsed: URL
  try {
    parsed = new URL(raw)
  } catch {
    throw new Error("the consent redirect must be http://127.0.0.1:<port>/")
  }
  if (
    parsed.protocol !== "http:" ||
    parsed.hostname !== "127.0.0.1" ||
    parsed.port.length === 0 ||
    parsed.pathname !== "/" ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    parsed.username.length > 0 ||
    parsed.password.length > 0
  ) {
    throw new Error("the consent redirect must be http://127.0.0.1:<port>/")
  }
  return parsed.origin
}

/**
 * Resolves with the query of the first callback request and ignores every
 * later one. The state is compared constant-time and the request is marked
 * handled before anything else happens, so a replay can never reach the code
 * exchange. A timer bounds the wait.
 */
function waitForConsentRequest(
  server: Server,
  expectedState: string,
  timeoutMs: number,
): Promise<URLSearchParams> {
  return new Promise((resolve, reject) => {
    let settled = false
    const finish = (error: Error | null, value?: URLSearchParams): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error !== null) reject(error)
      else resolve(value as URLSearchParams)
    }
    const timer = setTimeout(() => finish(new Error("consent timed out")), timeoutMs)
    timer.unref?.()
    let handled = false
    server.on("request", (request, response) => {
      response.writeHead(200, {
        "content-type": "text/plain; charset=utf-8",
        "cache-control": "no-store",
      })
      response.end("Consent received. You can close this window.\n")
      if (handled) return
      handled = true
      const url = new URL(request.url ?? "/", "http://127.0.0.1")
      // The state is checked first: an error callback from anyone else must
      // not be able to abort the in-flight consent.
      const state = url.searchParams.get("state") ?? ""
      if (!constantTimeTokenEqual(state, expectedState)) {
        finish(new Error("the consent state did not match; run the script again"))
        return
      }
      if (url.searchParams.has("error")) {
        finish(new Error("Google consent was declined"))
        return
      }
      const code = url.searchParams.get("code") ?? ""
      if (code.length === 0 || code.length > MAX_CODE_LENGTH) {
        finish(new Error("Google returned no usable code"))
        return
      }
      finish(null, url.searchParams)
    })
  })
}

/** Atomic `0600` write: temp file, fsync, rename, chmod. */
export async function writeConsentFile(file: string, content: string): Promise<void> {
  const tmp = `${file}.${process.pid}.${randomBytes(6).toString("hex")}.tmp`
  try {
    const handle = await open(tmp, "wx", FILE_MODE)
    try {
      await handle.writeFile(content, "utf8")
      await handle.sync()
    } finally {
      await handle.close()
    }
    await chmod(tmp, FILE_MODE)
    await rename(tmp, file)
    await chmod(file, FILE_MODE)
  } catch (error) {
    await unlink(tmp).catch(() => undefined)
    throw error
  }
}

export interface ConsentResult {
  file: string
  scopes: string[]
}

export interface ConsentOptions {
  clientId: string
  clientSecret: string
  outFile: string
  fetch?: FetchLike
  openBrowser?: (url: string) => void
  log?: (line: string) => void
  timeoutMs?: number
  now?: () => number
  authUrl?: string
  tokenUrl?: string
  /** Overwrite an existing output file. */
  force?: boolean
}

/**
 * Runs one consent round trip and writes the token file. The listener is
 * always closed, success or failure.
 */
export async function runConsent(options: ConsentOptions): Promise<ConsentResult> {
  const log = options.log ?? ((line: string) => console.log(line))
  const fetchImpl = options.fetch ?? fetch
  if (!options.force) {
    const exists = await stat(options.outFile).then(
      () => true,
      () => false,
    )
    if (exists) throw new Error(`${options.outFile} exists; pass --force to overwrite`)
  }
  const state = randomBytes(STATE_BYTES).toString("base64url")
  const verifier = randomBytes(VERIFIER_BYTES).toString("base64url")
  const challenge = pkceChallenge(verifier)
  const server = createServer()
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  try {
    const address = server.address() as AddressInfo
    const redirectUri = validateLoopbackRedirect(`http://127.0.0.1:${address.port}/`)
    const url = buildLoginUrl({
      clientId: options.clientId,
      redirectUri,
      state,
      challenge,
      authUrl: options.authUrl,
    })
    const wait = waitForConsentRequest(server, state, options.timeoutMs ?? CONSENT_TIMEOUT_MS)
    log(`Open this URL in the browser if it did not open: ${url}`)
    ;(options.openBrowser ?? openInBrowser)(url)
    const query = await wait
    const code = query.get("code") ?? ""
    const response = await fetchImpl(options.tokenUrl ?? GOOGLE_TOKEN_URL, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        code,
        client_id: options.clientId,
        client_secret: options.clientSecret,
        redirect_uri: redirectUri,
        grant_type: "authorization_code",
        code_verifier: verifier,
      }).toString(),
      signal: AbortSignal.timeout(EXCHANGE_TIMEOUT_MS),
    })
    const text = await response.text()
    if (!response.ok) throw new Error("Google refused the consent code exchange")
    if (text.length > MAX_TOKEN_RESPONSE_CHARS) {
      throw new Error("Google returned an oversized token answer")
    }
    let raw: unknown
    try {
      raw = JSON.parse(text) as unknown
    } catch {
      throw new Error("Google returned a malformed token answer")
    }
    const record = typeof raw === "object" && raw !== null ? (raw as Record<string, unknown>) : {}
    const refreshToken = typeof record.refresh_token === "string" ? record.refresh_token.trim() : ""
    if (refreshToken.length === 0) {
      throw new Error(
        "Google returned no refresh token; remove the app's access at myaccount.google.com/permissions and retry",
      )
    }
    const scopes =
      typeof record.scope === "string"
        ? record.scope.split(" ").filter((scope) => scope.length > 0)
        : [...GOOGLE_SCOPES]
    const createdAt = new Date((options.now ?? Date.now)()).toISOString()
    await writeConsentFile(
      options.outFile,
      `${JSON.stringify({ version: 1, refreshToken, scopes, createdAt })}\n`,
    )
    log(`Refresh token written to ${options.outFile} (0600); no token was printed.`)
    return { file: options.outFile, scopes }
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

/** Best-effort browser opener; the printed URL is the fallback. */
export function openInBrowser(url: string): void {
  const command =
    process.platform === "darwin" ? "open" : process.platform === "win32" ? "cmd" : "xdg-open"
  const args = process.platform === "win32" ? ["/c", "start", "", url] : [url]
  const child = spawn(command, args, { stdio: "ignore", detached: true })
  // Without a listener a missing opener would crash the script.
  child.on("error", () => undefined)
  child.unref()
}
