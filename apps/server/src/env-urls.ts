/**
 * URL-valued configuration readers split out of `env.ts` so the loader stays
 * inside the first-party file-length budget. No state, no logging of values.
 */
import type { EnvSource } from "./env-parse"
import { read } from "./env-parse"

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
