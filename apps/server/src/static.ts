import { readFile, stat } from "node:fs/promises"
import { extname, resolve, sep } from "node:path"

/**
 * Production static origin for the built web app.
 *
 * The BFF is the only browser-facing role in a deployment (architecture 03):
 * it serves `apps/web/dist` next to `/api/*` on the same origin. In development
 * Vite serves the shell and proxies `/api`, so this module is inert unless
 * `WEB_DIST_DIR` names an existing build.
 *
 * The shell itself is public: `/login` and the app boot are part of the SPA and
 * the API enforces authentication. Anything that names the API or `/healthz`
 * as its first segment never reaches the filesystem.
 */

/** Environment variable naming the built SPA directory. Empty disables it. */
export const WEB_DIST_ENV = "WEB_DIST_DIR"

/** Vite emits content-hashed files below `assets/`; they never change name. */
const IMMUTABLE_PREFIX = "/assets/"
const IMMUTABLE_CACHE = "public, max-age=31536000, immutable"
const SHELL_CACHE = "no-store"

/** First segments the application owns; a file of that name must not shadow them. */
const RESERVED_SEGMENTS = new Set(["api", "healthz"])

const CONTENT_TYPES: Record<string, string> = {
  ".css": "text/css; charset=utf-8",
  ".gif": "image/gif",
  ".html": "text/html; charset=utf-8",
  ".ico": "image/x-icon",
  ".jpeg": "image/jpeg",
  ".jpg": "image/jpeg",
  ".js": "text/javascript; charset=utf-8",
  ".json": "application/json",
  ".map": "application/json",
  ".mjs": "text/javascript; charset=utf-8",
  ".png": "image/png",
  ".svg": "image/svg+xml",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
  ".webmanifest": "application/manifest+json",
  ".webp": "image/webp",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
}

/** A path segment that can only be a file reference, never an SPA route. */
const LOOKS_LIKE_FILE = /\.[A-Za-z0-9]+$/

export interface WebDistOptions {
  /** Directory holding the Vite build. Injected so tests can use a fixture. */
  distDir: string
  /**
   * Origins the app may frame (artifact preview, code surface). Injected as
   * origins, never as a full URL: a CSP source expression has no path.
   */
  frameOrigins?: readonly string[]
}

/**
 * Reads `WEB_DIST_DIR`. A relative value is resolved against the working
 * directory; an empty or blank value disables static serving.
 */
export function webDistDir(
  source: Record<string, string | undefined> = process.env,
): string {
  const value = source[WEB_DIST_ENV]
  if (value === undefined) return ""
  const trimmed = value.trim()
  return trimmed.length > 0 ? resolve(trimmed) : ""
}

function contentType(path: string): string {
  const extension = extname(path).toLowerCase()
  return CONTENT_TYPES[extension] ?? "application/octet-stream"
}

function cacheControl(pathname: string): string {
  return pathname.startsWith(IMMUTABLE_PREFIX) ? IMMUTABLE_CACHE : SHELL_CACHE
}

const HTML_TYPE = "text/html; charset=utf-8"

/** Keeps only the origin of each configured frame URL: a CSP source has no path. */
export function frameOrigins(...urls: string[]): string[] {
  return urls.filter((url) => url.length > 0).map((url) => new URL(url).origin)
}

/**
 * The app origin's CSP. Scripts are same-origin files only (index.html has no
 * inline script), frames are the sandboxed artifact/code origins, and nothing
 * can be embedded, based or navigated elsewhere. `style-src 'unsafe-inline'`
 * is required by React style attributes; a nonce does not fit a static build.
 */
export function contentSecurityPolicy(frameOrigins: readonly string[] = []): string {
  return [
    "default-src 'self'",
    "script-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data:",
    // KaTeX ships one small font inlined as a data: URI by the bundler.
    "font-src 'self' data:",
    "connect-src 'self'",
    `frame-src ${["'self'", ...frameOrigins].join(" ")}`,
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join("; ")
}

/**
 * The first non-empty path segment, lower-cased. `//API/info`, `/Api` and
 * `/healthz/` all name a reserved route: repeated leading slashes and casing are
 * URL spelling, not a different resource. Only this check folds case; the
 * filesystem lookup below still uses the exact decoded path.
 */
function firstSegment(pathname: string): string {
  for (const segment of pathname.split("/")) {
    if (segment.length > 0) return segment.toLowerCase()
  }
  return ""
}

async function readFileOrUndefined(path: string): Promise<Buffer | undefined> {
  try {
    const info = await stat(path)
    if (!info.isFile()) return undefined
    return await readFile(path)
  } catch {
    return undefined
  }
}

function buildResponse(
  pathname: string,
  file: string,
  body: Buffer,
  head: boolean,
  frameOrigins: readonly string[],
): Response {
  const type = contentType(file)
  const headers: Record<string, string> = {
    "content-type": type,
    "content-length": String(body.byteLength),
    "cache-control": cacheControl(pathname),
    "x-content-type-options": "nosniff",
  }
  // Only the HTML shell executes script; a CSP on an asset is noise.
  if (type === HTML_TYPE) headers["content-security-policy"] = contentSecurityPolicy(frameOrigins)
  return new Response(head ? null : new Uint8Array(body), { status: 200, headers })
}

/**
 * Maps a request path onto `distDir`, or returns `undefined` when the file must
 * not be served. `resolve` normalises `..`, and the prefix check rejects
 * anything that climbed out of the directory as well as a sibling whose name
 * merely starts with the same characters.
 */
function fileWithin(distDir: string, pathname: string): string | undefined {
  if (pathname.includes("\u0000")) return undefined
  const target = resolve(distDir, `.${pathname}`)
  if (target !== distDir && !target.startsWith(`${distDir}${sep}`)) return undefined
  return target
}

/**
 * Answers a `GET`/`HEAD` from the build, or `undefined` so the caller can fall
 * through to the application (API routes, JSON 404). Only `GET`/`HEAD` are
 * considered, and a reserved first segment is never resolved against the
 * filesystem.
 */
export async function serveStatic(
  options: WebDistOptions,
  request: Request,
): Promise<Response | undefined> {
  if (request.method !== "GET" && request.method !== "HEAD") return undefined

  let pathname: string
  try {
    pathname = decodeURIComponent(new URL(request.url).pathname)
  } catch {
    return undefined
  }

  if (RESERVED_SEGMENTS.has(firstSegment(pathname))) return undefined

  const target = fileWithin(options.distDir, pathname)
  if (target === undefined) return undefined

  const head = request.method === "HEAD"
  const frames = options.frameOrigins ?? []
  const direct = await readFileOrUndefined(target)
  if (direct) return buildResponse(pathname, target, direct, head, frames)

  // A missing file with an extension is a real 404, not an SPA route: an
  // absent `/assets/app.js` must not answer `index.html`.
  if (LOOKS_LIKE_FILE.test(pathname)) return undefined

  const shell = await readFileOrUndefined(resolve(options.distDir, "index.html"))
  if (!shell) return undefined
  return buildResponse("/", resolve(options.distDir, "index.html"), shell, head, frames)
}
