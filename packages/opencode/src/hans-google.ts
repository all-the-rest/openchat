import type {
  GoogleCallbackExchange,
  GoogleConnectState,
  GoogleLoginUrl,
  GoogleStatus,
} from "@openchat/contracts"
import { GOOGLE_CONNECT_STATES } from "@openchat/contracts"
import { BackendError } from "./errors"
import { HansHttpError, type HansClient } from "./hans-client"
import { asRecord } from "./hans-records"
import { truncateChars, type Sanitize } from "./hans-sanitize"

/**
 * Hans Google connect surface (#87, hans#85): status, login-url, callback
 * exchange and disconnect-revoke. Hans owns the OAuth logic and the token
 * store — this adapter forwards exactly the documented contract and picks
 * fields out of the answers, so nothing Hans adds later (least of all token
 * material) can cross the port by accident.
 *
 * Until Hans ships these routes they answer 404 (or 403 to the BFF service
 * user, or 501), which maps to `unsupported` citing hans#85 — the same posture as
 * the MCP admin surface before it landed. Every other Hans failure on this
 * surface is genericized to a fixed message: a Google error body could
 * quote the callback code, and the service-secret sanitizer does not know it.
 */
const GOOGLE_UNSUPPORTED =
  "Hans Google connect is not available yet (hans#85)"
const GOOGLE_UNAVAILABLE = "Hans backend unavailable"
const GOOGLE_REJECTED = "Hans rejected the Google request"

async function googleCall<T>(run: () => Promise<T>): Promise<T> {
  try {
    return await run()
  } catch (error) {
    if (error instanceof HansHttpError) {
      if (error.status === 403 || error.status === 404 || error.status === 501) {
        throw new BackendError("unsupported", GOOGLE_UNSUPPORTED)
      }
      if (error.status === 400) {
        throw new BackendError("invalid", GOOGLE_REJECTED)
      }
      throw new BackendError("unavailable", GOOGLE_UNAVAILABLE)
    }
    throw error
  }
}

const MAX_ACCOUNT_LENGTH = 320
const MAX_SCOPE_LENGTH = 128
const MAX_SCOPES = 32
const SCOPE_URL_PREFIX = "https://www.googleapis.com/auth/"

function cleanBounded(value: unknown, max: number, sanitize: Sanitize): string | null {
  if (typeof value !== "string") return null
  const clean = sanitize(value).trim()
  if (clean.length === 0) return null
  return truncateChars(clean, max)
}

/** Hans status scopes arrive as short names (contract) or full Google URLs. */
function normalizeScopes(raw: unknown, sanitize: Sanitize): string[] {
  if (!Array.isArray(raw)) return []
  const scopes: string[] = []
  for (const item of raw) {
    if (scopes.length >= MAX_SCOPES) break
    let scope = cleanBounded(item, MAX_SCOPE_LENGTH, sanitize)
    if (!scope) continue
    if (scope.startsWith(SCOPE_URL_PREFIX)) {
      scope = scope.slice(SCOPE_URL_PREFIX.length)
    }
    if (scope.length > 0 && !scopes.includes(scope)) scopes.push(scope)
  }
  return scopes
}

function googleState(value: unknown): GoogleConnectState | null {
  return typeof value === "string" &&
    (GOOGLE_CONNECT_STATES as readonly string[]).includes(value)
    ? (value as GoogleConnectState)
    : null
}

/** Maps Hans' status answer onto the contract; extra fields never cross. */
export function normalizeGoogleStatus(raw: unknown, sanitize: Sanitize): GoogleStatus {
  const record = asRecord(raw)
  const state = record ? googleState(record.state) : null
  if (!state) {
    throw new BackendError("unavailable", "Hans backend returned an invalid Google status")
  }
  // `disconnected` and `not_configured` (#288) carry no account/scopes:
  // neither is a grant-bearing state.
  const granted = state === "connected" || state === "needs_auth"
  return {
    state,
    account: granted ? cleanBounded(record?.account, MAX_ACCOUNT_LENGTH, sanitize) : null,
    scopes: granted ? normalizeScopes(record?.scopes, sanitize) : [],
  }
}

const MAX_LOGIN_URL_LENGTH = 4096

/**
 * The login URL is validated for shape only, never sanitized (rewriting it
 * could corrupt its query) and never logged. The BFF additionally applies
 * its host allowlist before handing it to the browser.
 */
function normalizeGoogleLoginUrl(raw: unknown): GoogleLoginUrl {
  const url = asRecord(raw)?.url
  if (
    typeof url !== "string" ||
    url.length === 0 ||
    url.length > MAX_LOGIN_URL_LENGTH ||
    /[\s\u0000-\u001f\u007f]/.test(url)
  ) {
    throw new BackendError("unavailable", "Hans backend returned an invalid Google login URL")
  }
  return { url }
}

export async function getHansGoogleStatus(client: HansClient): Promise<GoogleStatus> {
  const raw = await googleCall(() =>
    client.requestJson<unknown>("GET", "/api/google/status"),
  )
  return normalizeGoogleStatus(raw, client.sanitize)
}

export async function getHansGoogleLoginUrl(client: HansClient): Promise<GoogleLoginUrl> {
  const raw = await googleCall(() =>
    client.requestJson<unknown>("POST", "/api/google/login-url", {}),
  )
  return normalizeGoogleLoginUrl(raw)
}

/** Forwards exactly `{code, state}` — the only keys Hans ever receives. */
export async function exchangeHansGoogleCallback(
  client: HansClient,
  input: GoogleCallbackExchange,
): Promise<void> {
  await googleCall(() =>
    client.requestJson<unknown>("POST", "/api/google/callback", {
      code: input.code,
      state: input.state,
    }),
  )
}

export async function disconnectHansGoogle(client: HansClient): Promise<void> {
  await googleCall(() =>
    client.requestJson<unknown>("POST", "/api/google/disconnect", {}),
  )
}
