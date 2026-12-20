/**
 * Hans' per-call MCP principal assertion (#97), verified by the sidecar.
 *
 * Hans v0.15.0 sends this header set on every HTTP `tools/call` when the
 * operator sets `mcp.servers[].principalSecret` (`hans/src/mcp.rs`
 * `principal_headers`, `hans/src/mcp/connection.rs`):
 *
 *   x-hans-user, x-hans-session (optional), x-hans-assertion-ts,
 *   x-hans-assertion = HMAC-SHA256(secret,
 *     "hans-mcp-principal-v1\n<ts>\n<server>\n<tool>\n<user>\n<session>")
 *
 * The static bearer token stays transport authentication; this assertion is
 * what names the end user. A sidecar that has the secret must verify it and
 * refuse a call without it: never read `x-hans-user` as a bare header.
 */
import { createHmac, timingSafeEqual } from "node:crypto"

export interface McpPrincipal {
  user: string
  session?: string
}

export const HANS_PRINCIPAL_USER_HEADER = "x-hans-user"
export const HANS_PRINCIPAL_SESSION_HEADER = "x-hans-session"
export const HANS_PRINCIPAL_TS_HEADER = "x-hans-assertion-ts"
export const HANS_PRINCIPAL_ASSERTION_HEADER = "x-hans-assertion"
export const HANS_PRINCIPAL_SKEW_SECONDS = 60

export interface HansPrincipalOptions {
  /** The same value as `mcp.servers[].principalSecret` in hans.json. */
  secret: string
  /** This sidecar's server name exactly as Hans knows it (openchat-memory). */
  server: string
  skewSeconds?: number
  /** Injected clock for tests; milliseconds since the epoch. */
  now?: () => number
}

export interface HansPrincipalInput {
  /** The MCP tool name from `params.name` of the tools/call request. */
  tool: string
  header(name: string): string | undefined
}

export type HansPrincipalCheck =
  | { ok: true; principal: McpPrincipal }
  | { ok: false; reason: "missing" | "invalid" | "stale" | "forged" }

const VISIBLE = /^[\x21-\x7e]{1,200}$/

/** The exact bytes Hans signs (Hans `principal_payload`). */
export function hansPrincipalPayload(
  timestamp: number,
  server: string,
  tool: string,
  user: string,
  session: string,
): string {
  return `hans-mcp-principal-v1\n${timestamp}\n${server}\n${tool}\n${user}\n${session}`
}

export function signHansPrincipal(
  secret: string,
  input: { timestamp: number; server: string; tool: string; user: string; session: string },
): string {
  const payload = hansPrincipalPayload(
    input.timestamp,
    input.server,
    input.tool,
    input.user,
    input.session,
  )
  return createHmac("sha256", secret).update(payload).digest("hex")
}

/**
 * Verifies one tools/call assertion: every header present, the timestamp in
 * the skew window, the HMAC bound to this server and this tool. Failures are
 * uniform to the caller; the reason stays internal for logs-free debugging.
 */
export function verifyHansPrincipal(
  options: HansPrincipalOptions,
  input: HansPrincipalInput,
): HansPrincipalCheck {
  const user = input.header(HANS_PRINCIPAL_USER_HEADER)?.trim() ?? ""
  const session = input.header(HANS_PRINCIPAL_SESSION_HEADER)?.trim() || undefined
  const rawTimestamp = input.header(HANS_PRINCIPAL_TS_HEADER)?.trim() ?? ""
  const assertion = input.header(HANS_PRINCIPAL_ASSERTION_HEADER)?.trim() ?? ""
  if (user === "" && rawTimestamp === "" && assertion === "") return { ok: false, reason: "missing" }
  if (
    !VISIBLE.test(user) ||
    (session !== undefined && !VISIBLE.test(session)) ||
    !/^\d{1,12}$/.test(rawTimestamp) ||
    !/^[0-9a-fA-F]{64}$/.test(assertion)
  ) {
    return { ok: false, reason: "invalid" }
  }
  const timestamp = Number(rawTimestamp)
  const now = Math.floor((options.now?.() ?? Date.now()) / 1000)
  const skew = options.skewSeconds ?? HANS_PRINCIPAL_SKEW_SECONDS
  if (!Number.isSafeInteger(timestamp) || Math.abs(now - timestamp) > skew) {
    return { ok: false, reason: "stale" }
  }
  const expected = signHansPrincipal(options.secret, {
    timestamp,
    server: options.server,
    tool: input.tool,
    user,
    session: session ?? "",
  })
  const left = Buffer.from(expected, "hex")
  const right = Buffer.from(assertion, "hex")
  if (left.length !== right.length || !timingSafeEqual(left, right)) {
    return { ok: false, reason: "forged" }
  }
  return { ok: true, principal: { user, ...(session !== undefined ? { session } : {}) } }
}

export interface HansPrincipalEnv {
  secret: string
  server: string
}

/**
 * Reads the sidecar's own principal configuration. Unset (both) keeps the
 * single-user behaviour; setting only one is a startup error, because a
 * half-configured verifier would silently trust or silently refuse.
 */
export function hansPrincipalFromEnv(
  source: Record<string, string | undefined>,
): HansPrincipalEnv | undefined {
  const secret = source.HANS_MCP_PRINCIPAL_SECRET?.trim() ?? ""
  const server = source.HANS_MCP_SERVER_NAME?.trim() ?? ""
  if (secret === "" && server === "") return undefined
  if (secret === "" || server === "") {
    throw new Error(
      "HANS_MCP_PRINCIPAL_SECRET and HANS_MCP_SERVER_NAME must be set together",
    )
  }
  if (secret.length < 32) {
    throw new Error("HANS_MCP_PRINCIPAL_SECRET must be at least 32 characters")
  }
  return { secret, server }
}
