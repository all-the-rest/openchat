/**
 * Web Share Target POST leg (#105): the public ingest and the authenticated
 * one-time claim.
 *
 * The manifest registers `POST /share` with `multipart/form-data` and a
 * `files` param. The OS share sheet has no OpenChat session, so the ingest
 * parses the form, caps every field and file, stashes the share in memory and
 * answers a 303 back into the app (`/share?stash=<token>`); the SPA route then
 * survives the normal login round trip and claims the stash exactly once via
 * `POST /api/share/stash/:token` (a session route - the public share prefix is
 * GET-only). Text-only shares keep the GET leg alive: they redirect to
 * `/share?title=…&text=…&url=…`, the exact URL the GET share target used,
 * as long as that URL stays short; a longer text share is stashed like a
 * file share so the redirect never carries a huge query.
 *
 * The ingest is a new unauthenticated surface, so it is bounded on every
 * axis: the body cap (`bodyCapForPath`), the stash caps (files, bytes,
 * entries), a per-address throttle, and a short expiry. It never writes to
 * disk and never touches the chat-file store; files only reach a chat after
 * the owner sends the prompt, through the ordinary authenticated upload.
 */
import type { Hono } from "hono"
import { CHAT_FILE_NAME_MAX } from "@openchat/contracts"
import type { AppEnv } from "./app"
import { jsonError } from "./http"
import { clientAddress } from "./middleware"
import {
  SHARE_TARGET_BODY_MAX_BYTES,
  SHARE_TARGET_PATH,
  ShareTargetError,
  type ShareTargetStore,
  type StashedShareFile,
} from "./share-target-store"
import { FixedWindowThrottle } from "./throttle"

/** Authenticated claim; POST, so the GET-only public share prefix never matches. */
export const SHARE_TARGET_CLAIM_PREFIX = "/api/share/stash/"

/** Ingest budget per client address: enough for a person, not for a flood. */
export const SHARE_TARGET_INGEST_LIMIT = 30
export const SHARE_TARGET_INGEST_WINDOW_MS = 60_000

/**
 * Raw text caps before a stash or a redirect URL is built. They mirror the
 * composer's field caps (`apps/web/src/pwa/share.ts`): the client re-caps on
 * compose, this only keeps the URL and the stash bounded.
 */
export const SHARE_TITLE_MAX = 200
export const SHARE_TEXT_MAX = 4000
export const SHARE_URL_MAX = 2048

/**
 * A redirect URL stays comfortably below common 8 KiB URL limits. A text
 * share that would encode longer rides the same stash as files instead.
 */
export const SHARE_REDIRECT_MAX_LENGTH = 8 * 1024

export interface ShareTargetRouteDeps {
  store: ShareTargetStore
  /** Reads the forwarding headers only behind the operator's TRUST_PROXY. */
  trustProxy: boolean
  /** Injected by tests; defaults to one bounded per-address bucket. */
  throttle?: FixedWindowThrottle
}

/** Redirect back into the app with an honest, localizable failure code. */
function errorRedirect(code: "too_large" | "too_many" | "busy" | "invalid") {
  return { status: 303 as const, location: `${SHARE_TARGET_PATH}?shareError=${code}` }
}

function capByCodePoints(value: string, limit: number): string {
  const points = [...value]
  return points.length <= limit ? value : points.slice(0, limit).join("")
}

/** One string form field, trimmed and capped; a File under the same key is ignored. */
function textField(value: unknown, limit: number): string {
  const first = Array.isArray(value) ? value[0] : value
  return typeof first === "string" ? capByCodePoints(first.trim(), limit) : ""
}

/**
 * A file name the chat-file upload will accept later: one path segment, no
 * control characters, no leading dot, bounded. The original name is kept when
 * it is already safe; sharing a `.env` or a name with slashes still works as
 * `env` / the last segment instead of failing the whole share.
 */
export function sharedFileName(raw: string): string {
  const base = raw.split(/[\\/]/).pop() ?? ""
  const cleaned = base
    .normalize("NFC")
    .replace(/[\u0000-\u001f\u007f]/g, "")
    .trim()
  const name = [...cleaned.replace(/^\.+/, "")].slice(0, CHAT_FILE_NAME_MAX).join("").trim()
  return name.length > 0 && name !== "." && name !== ".." ? name : "shared-file"
}

/** Registers both legs; the ingest is public by nature, the claim is gated. */
export function registerShareTargetRoutes(
  app: Hono<AppEnv>,
  deps: ShareTargetRouteDeps,
): void {
  const throttle =
    deps.throttle ??
    new FixedWindowThrottle({
      limit: SHARE_TARGET_INGEST_LIMIT,
      windowMs: SHARE_TARGET_INGEST_WINDOW_MS,
    })

  app.post(SHARE_TARGET_PATH, async (c) => {
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")

    const address = clientAddress(c, deps.trustProxy)
    if (throttle.check(address).limited) {
      const { status, location } = errorRedirect("busy")
      return c.redirect(location, status)
    }
    throttle.record(address)

    const declared = Number(c.req.header("content-length") ?? "")
    if (Number.isFinite(declared) && declared > SHARE_TARGET_BODY_MAX_BYTES) {
      const { status, location } = errorRedirect("too_large")
      return c.redirect(location, status)
    }
    const mediaType = (c.req.header("content-type") ?? "").split(";")[0]?.trim().toLowerCase()
    if (mediaType !== "multipart/form-data" && mediaType !== "application/x-www-form-urlencoded") {
      const { status, location } = errorRedirect("invalid")
      return c.redirect(location, status)
    }

    // Malformed multipart (missing boundary, truncated part) rejects here.
    // That is client input on a public surface, so it must never become a
    // 500: answer the same in-app error as any other unreadable share.
    const body = await c.req.parseBody({ all: true }).catch(() => null)
    if (!body) {
      const { status, location } = errorRedirect("invalid")
      return c.redirect(location, status)
    }
    const title = textField(body.title, SHARE_TITLE_MAX)
    const text = textField(body.text, SHARE_TEXT_MAX)
    const url = textField(body.url, SHARE_URL_MAX)
    const raw = body.files
    const picked = (Array.isArray(raw) ? raw : raw === undefined ? [] : [raw]).filter(
      (value): value is File => value instanceof File,
    )

    const params = new URLSearchParams()
    if (title) params.set("title", title)
    if (text) params.set("text", text)
    if (url) params.set("url", url)
    const query = params.toString()
    const draftTarget = `${SHARE_TARGET_PATH}${query ? `?${query}` : ""}`

    // Text-only shares keep the original GET draft URL while it stays short;
    // a long share is stashed like a file share so no giant URL is emitted.
    if (picked.length === 0 && draftTarget.length <= SHARE_REDIRECT_MAX_LENGTH) {
      return c.redirect(draftTarget, 303)
    }

    const files: StashedShareFile[] = []
    for (const file of picked) {
      files.push({
        name: sharedFileName(file.name),
        bytes: new Uint8Array(await file.arrayBuffer()),
      })
    }
    try {
      const { token } = deps.store.stash({ title, text, url, files })
      return c.redirect(`${SHARE_TARGET_PATH}?stash=${token}`, 303)
    } catch (error) {
      if (!(error instanceof ShareTargetError)) throw error
      const { status, location } = errorRedirect(
        error.code === "too-many-files" ? "too_many" : "too_large",
      )
      return c.redirect(location, status)
    }
  })

  app.post(`${SHARE_TARGET_CLAIM_PREFIX}:token`, async (c) => {
    c.header("Cache-Control", "no-store")
    c.header("Referrer-Policy", "no-referrer")
    const share = deps.store.claim(c.req.param("token"))
    if (!share) {
      return jsonError(c, 404, "share_unknown", "This shared content is no longer available")
    }
    // The response is the share itself: text fields plus the files, as the
    // multipart form the browser's `formData()` parses back into File objects.
    const form = new FormData()
    form.set("title", share.title)
    form.set("text", share.text)
    form.set("url", share.url)
    for (const file of share.files) {
      form.append("files", new File([file.bytes], file.name))
    }
    const serialized = new Response(form)
    return c.body(await serialized.arrayBuffer(), 200, {
      "content-type": serialized.headers.get("content-type") ?? "multipart/form-data",
      "cache-control": "no-store",
      "x-content-type-options": "nosniff",
    })
  })
}
