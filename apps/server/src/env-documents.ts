/**
 * Documents-surface configuration for the BFF (issue #107). The BFF is the
 * only process that talks to the headless documents service, so both service
 * credentials and the internal route token live here, never in the MCP
 * sidecar. Keeping the rules in their own module lets `env.ts` stay under the
 * file-length ceiling and makes them testable without a process env.
 */

/** A short bearer token is guessable by anything that can reach a route. */
export const MIN_DOCUMENTS_TOKEN_LENGTH = 32

/** In-stack default: `documents` stays on the base `backend` network. */
export const DEFAULT_DOCUMENTS_URL = "http://documents:8099"

export interface DocumentsEnvInput {
  /** Raw `DOCUMENTS_URL`; trimmed, `undefined` when unset. */
  url?: string
  /** Raw `DOCUMENTS_TOKEN`; exact characters, `undefined` when unset. */
  serviceToken?: string
  /** Raw `DOCUMENTS_INTERNAL_TOKEN`; exact characters, `undefined` when unset. */
  internalToken?: string
}

export interface DocumentsEnv {
  /** Base URL of the headless documents service. */
  url: string
  /** Bearer token for the service; empty when the surface is unconfigured. */
  serviceToken: string
  /** Bearer token for `POST /internal/documents`; empty when unconfigured. */
  internalToken: string
}

export interface DocumentsEnvOptions {
  production: boolean
}

function readUrl(raw: string | undefined): string {
  const value = (raw ?? "").trim()
  if (!value) return DEFAULT_DOCUMENTS_URL
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error("DOCUMENTS_URL must be an absolute http(s) URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("DOCUMENTS_URL must use http or https")
  }
  if (url.username || url.password || url.search || url.hash) {
    throw new Error("DOCUMENTS_URL must not carry credentials, a query or a fragment")
  }
  const path = url.pathname.replace(/\/+$/, "")
  return path.length > 0 ? `${url.origin}${path}` : url.origin
}

/**
 * Read one token without ever echoing its value. Short values are a typo, so
 * they refuse boot in every mode. A missing token leaves the surface
 * unconfigured (the route answers 503); there is no ephemeral fallback,
 * because neither the sidecar nor the service could ever know a generated one.
 */
function readToken(raw: string | undefined, variable: string): string {
  const token = raw ?? ""
  if (token.length > 0 && token.length < MIN_DOCUMENTS_TOKEN_LENGTH) {
    throw new Error(
      `${variable} must be at least ${MIN_DOCUMENTS_TOKEN_LENGTH} characters`,
    )
  }
  return token
}

/**
 * Both tokens or neither: a half-configured production boot fails closed
 * instead of running a route that can only answer 401 or 503. The remote
 * OpenCode-shaped stack sets neither — its documents tools stay in the python
 * tool, and this surface stays off (issue #107 / #66).
 */
export function loadDocumentsEnv(
  input: DocumentsEnvInput,
  options: DocumentsEnvOptions,
): DocumentsEnv {
  const serviceToken = readToken(input.serviceToken, "DOCUMENTS_TOKEN")
  const internalToken = readToken(input.internalToken, "DOCUMENTS_INTERNAL_TOKEN")
  if (
    options.production &&
    Boolean(serviceToken) !== Boolean(internalToken)
  ) {
    throw new Error(
      "DOCUMENTS_TOKEN and DOCUMENTS_INTERNAL_TOKEN must be set together " +
        "when NODE_ENV=production",
    )
  }
  return {
    url: readUrl(input.url),
    serviceToken,
    internalToken,
  }
}
