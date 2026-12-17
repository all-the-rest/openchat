/**
 * URL-valued configuration readers split out of `env.ts` so the loader stays
 * inside the first-party file-length budget. No state, no logging of values.
 */
import type { EnvSource } from "./env-parse"
import { read } from "./env-parse"

const DEFAULT_OPENCODE_URL = "http://127.0.0.1:4096"

/**
 * Validates the upstream host URL. A typo fails the boot instead of silently
 * falling back to localhost; embedded credentials are rejected (the Basic
 * header comes from `OPENCODE_USERNAME`/`OPENCODE_PASSWORD`, never a URL).
 */
export function readOpencodeUrl(source: EnvSource): string {
  const raw = read(source, "OPENCODE_URL")
  if (!raw) return DEFAULT_OPENCODE_URL
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("OPENCODE_URL must be an absolute http(s) URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("OPENCODE_URL must use http or https")
  }
  if (url.username || url.password) {
    throw new Error(
      "OPENCODE_URL must not embed credentials; use OPENCODE_USERNAME and OPENCODE_PASSWORD",
    )
  }
  // A query or fragment would be dropped by URL resolution anyway; strip the
  // trailing slash and any search/hash so the value equals what is used.
  const path = url.pathname.replace(/\/+$/, "")
  return path.length > 0 ? `${url.origin}${path}` : url.origin
}

/**
 * The Code host origin is optional (empty = surface off); when set it must be
 * a bare origin (ticket audience + entry URL base). The value is never echoed.
 */
export function readCodeHostOrigin(source: EnvSource): string {
  const raw = read(source, "CODE_HOST_ORIGIN")
  if (!raw) return ""
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("CODE_HOST_ORIGIN must be an absolute http(s) origin")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("CODE_HOST_ORIGIN must use http or https")
  }
  if (url.username || url.password) {
    throw new Error("CODE_HOST_ORIGIN must not embed credentials")
  }
  if (url.search || url.hash) {
    throw new Error("CODE_HOST_ORIGIN must not carry a query or fragment")
  }
  if (url.pathname !== "/" && url.pathname !== "") {
    throw new Error("CODE_HOST_ORIGIN must be an origin without a path")
  }
  return url.origin
}
