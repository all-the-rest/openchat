/**
 * Path rules for the node adapter's pre-buffer authentication gate.
 *
 * Kept out of `node-adapter.ts` so the adapter stays within the length budget;
 * nothing here buffers, authenticates or knows a request body.
 */
import { INVITE_ACCEPT_PATH, LOGIN_PATH } from "./middleware"

/**
 * Decodes a pathname the way Hono routing sees it, mirroring the installed
 * Hono helpers (`node_modules/hono/dist/utils/url.js`): `tryDecode` (:60-72)
 * retries per `%XX` run and keeps undecodable runs raw, and
 * `decodeURIWithPreservedPercent` (:83) shields `%25` first so `%2561`
 * stays the literal non-`/api` spelling `%2561`. `getPath` (:95) applies
 * both. A whole-string `decodeURI` fallback would instead skip the gate
 * whenever any malformed run appears anywhere in the path.
 */
export function decodedPathname(pathname: string): string {
  if (!pathname.includes("%")) return pathname
  const decoder = (value: string): string =>
    decodeURI(value.includes("%25") ? value.replace(/%25/g, "%2525") : value)
  try {
    return decoder(pathname)
  } catch {
    return pathname.replace(/(?:%[0-9A-Fa-f]{2})+/g, (match) => {
      try {
        return decoder(match)
      } catch {
        return match
      }
    })
  }
}

/** Whether the pre-buffer gate guards this decoded path (public credential routes exempt). */
export function isGatedApiPath(decoded: string): boolean {
  return (
    decoded !== LOGIN_PATH &&
    decoded !== INVITE_ACCEPT_PATH &&
    (decoded === "/api" || decoded.startsWith("/api/"))
  )
}
