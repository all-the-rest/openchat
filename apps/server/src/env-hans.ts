/**
 * Hans backend configuration. Kept in its own module so `env.ts` stays under
 * the file-length ceiling and URL validation mirrors `OPENCODE_URL`.
 */
import { read, readSecret } from "./env-parse"

export const DEFAULT_HANS_URL = "http://127.0.0.1:8787"

export interface HansEnv {
  HANS_URL: string
  /** Hans service-user name; must match a configured Hans user. */
  HANS_USERNAME: string
  /** Basic-auth password for that Hans service user; server-side only. */
  HANS_PASSWORD: string
  /**
   * Legacy model fallback/default preference; deprecated in favour of Hans'
   * `/api/models` catalogue. Synthesized only when that catalogue is empty; it
   * never locks prompt validation when catalogue entries exist.
   */
  HANS_MODEL: string
}

function readHansUrl(source: Record<string, string | undefined>): string {
  const raw = read(source, "HANS_URL")
  if (!raw) return DEFAULT_HANS_URL
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw new Error("HANS_URL must be an absolute http(s) URL")
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new Error("HANS_URL must use http or https")
  }
  if (url.username || url.password) {
    throw new Error(
      "HANS_URL must not embed credentials; use HANS_USERNAME and HANS_PASSWORD",
    )
  }
  const path = url.pathname.replace(/\/+$/, "")
  return path.length > 0 ? `${url.origin}${path}` : url.origin
}

export function loadHansEnv(
  source: Record<string, string | undefined>,
  options: { backendMode: string; warn: (message: string) => void; production?: boolean },
): HansEnv {
  const password = readSecret(source, "HANS_PASSWORD") ?? ""
  if (options.backendMode === "hans" && !password) {
    // Production refuses to boot credential-less (Compose also requires it);
    // development keeps the warn-only behavior so a local Hans can be probed.
    if (options.production) {
      throw new Error(
        "HANS_PASSWORD must be set when BACKEND_MODE=hans and NODE_ENV=production",
      )
    }
    options.warn("BACKEND_MODE=hans without HANS_PASSWORD; Hans will answer 401")
  }
  return {
    HANS_URL: readHansUrl(source),
    HANS_USERNAME: read(source, "HANS_USERNAME") ?? "hans",
    HANS_PASSWORD: password,
    HANS_MODEL: read(source, "HANS_MODEL") ?? "",
  }
}
