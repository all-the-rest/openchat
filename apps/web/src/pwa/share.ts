/**
 * Web Share Target (GET form, #86): pure parsing/composition of the
 * `title`/`text`/`url` query parameters Chromium appends to the manifest
 * `share_target` action (`/share`).
 *
 * Shared content becomes composer draft text only — through the landing
 * page's `fillRequest` state, exactly like a landing suggestion. It is
 * never sent automatically and a shared `url` is never navigated to: every
 * value here is a plain string destined for a textarea.
 *
 * Bounds (see `docs/implementation/49-share-target.md`): each field is
 * trimmed, then capped by code points — title 200, text 4000, url 2048 —
 * and the composed draft is capped at 6000 code points. Capping happens
 * on the decoded strings by code point (`[...str]`), so a cut can never
 * split a surrogate pair or a percent-encoded byte sequence in the raw
 * URL: the raw `search`/`from` strings are never sliced.
 *
 * Truncation is never silent: when any cap cuts a kept field (or the
 * total), the composed draft ends with a single `…` marker — the
 * bounded-echo style of `NotFoundPage` — placed once, at the very end
 * of the draft, rather than once per truncated field. The marker
 * counts toward the 6000 total bound; a composition cut by a field cap
 * alone (still under the total) may therefore reach that field cap
 * plus the one-point marker, exactly as the not-found echo reaches
 * 80 + `…`.
 */
export const SHARE_TITLE_LIMIT = 200
export const SHARE_TEXT_LIMIT = 4000
export const SHARE_URL_LIMIT = 2048
export const SHARE_TOTAL_LIMIT = 6000

/** Single trailing marker appended once when any cap truncates the draft. */
export const SHARE_TRUNCATION_MARKER = "…"

export interface ShareTargetInput {
  title?: string | null
  text?: string | null
  url?: string | null
}

/** Truncates to at most `limit` Unicode code points (surrogate-safe). */
export function capByCodePoints(value: string, limit: number): string {
  const points = [...value]
  if (points.length <= limit) return value
  return points.slice(0, limit).join("")
}

function trimmed(value: string | null | undefined): string {
  return (value ?? "").trim()
}

/**
 * Reads the first `title`/`text`/`url` occurrence from a query string
 * (leading `?` optional; `+` decodes to a space per form encoding).
 * Returns the raw decoded values, trimmed; capping is `compose`'s job.
 */
export function parseShareTarget(search: string): Required<ShareTargetInput> {
  const params = new URLSearchParams(search)
  return {
    title: trimmed(params.get("title")),
    text: trimmed(params.get("text")),
    url: trimmed(params.get("url")),
  }
}

/**
 * Composition rule (pinned by `test/share-target.test.ts`):
 *
 * - order is title, text, url, joined by a blank line (`\n\n`);
 * - a title identical to the text is dropped (the text already carries
 *   it), but a title merely contained in the text is kept;
 * - a url already present as a substring of the *capped* kept title
 *   or text is not repeated on its own line. Dedup is decided on the
 *   capped parts — before joining, and before the truncation marker
 *   is placed at the very end — so a url that only sat beyond a
 *   field cap (or straddling it) is appended as its own block
 *   instead of vanishing with the truncated tail. Short shares are
 *   unaffected; the trade-off is bounded repetition (a straddling
 *   url's visible prefix may repeat), never silent loss. The total
 *   cap below can still cut the tail of an appended block when the
 *   joined draft exceeds it;
 * - each kept part is then capped (see the limits above), joined, and
 *   the whole draft capped at `SHARE_TOTAL_LIMIT` code points;
 * - if any cap cut a kept part or the total, the draft ends with one
 *   `SHARE_TRUNCATION_MARKER` (see the bounds note): the marker is
 *   appended only after the capped-parts dedup above, so its
 *   placement at the end cannot break that re-check, a part dropped
 *   by dedup never counts as truncated, and untruncated compositions
 *   carry no marker;
 * - all-empty input composes to `""` (the caller redirects to the plain
 *   landing page instead of filling an empty draft).
 */
export function composeSharedText(input: ShareTargetInput): string {
  const title = trimmed(input.title)
  const text = trimmed(input.text)
  const url = trimmed(input.url)

  let truncated = false
  const parts: string[] = []
  const pushCapped = (value: string, limit: number) => {
    if ([...value].length > limit) truncated = true
    parts.push(capByCodePoints(value, limit))
  }
  // Cap the kept parts first: url dedup is decided on these capped
  // values (see the rule above), and the truncation marker is only
  // appended to the joined draft afterwards, at its very end.
  const keepTitle = Boolean(title && title !== text)
  const cappedTitle = keepTitle ? capByCodePoints(title, SHARE_TITLE_LIMIT) : ""
  const cappedText = text ? capByCodePoints(text, SHARE_TEXT_LIMIT) : ""
  if (keepTitle) {
    if ([...title].length > SHARE_TITLE_LIMIT) truncated = true
    parts.push(cappedTitle)
  }
  if (text) {
    if ([...text].length > SHARE_TEXT_LIMIT) truncated = true
    parts.push(cappedText)
  }
  if (url && !cappedTitle.includes(url) && !cappedText.includes(url)) {
    pushCapped(url, SHARE_URL_LIMIT)
  }
  const joined = parts.join("\n\n")
  const joinedPoints = [...joined]
  if (joinedPoints.length > SHARE_TOTAL_LIMIT) truncated = true
  if (!truncated) return joined
  // One marker at the total end, inside the total bound: below the
  // total it simply appends; at/over it, it replaces the cut point.
  if (joinedPoints.length >= SHARE_TOTAL_LIMIT) {
    return `${joinedPoints.slice(0, SHARE_TOTAL_LIMIT - 1).join("")}${SHARE_TRUNCATION_MARKER}`
  }
  return `${joined}${SHARE_TRUNCATION_MARKER}`
}

/** The full GET share-target pipeline: query string in, draft text out. */
export function sharedTextFromSearch(search: string): string {
  return composeSharedText(parseShareTarget(search))
}

/**
 * POST share-target handoff (#105). The BFF ingest answers
 * `/share?stash=<token>` (files, or any multipart share) or
 * `/share?shareError=<code>`; the token is the one-time claim credential.
 */
export const SHARE_STASH_PARAM = "stash"
export const SHARE_ERROR_PARAM = "shareError"

/** Failure codes the BFF redirect and the client claim can produce. */
export type ShareErrorCode = "too_large" | "too_many" | "busy" | "invalid" | "expired" | "failed"

const SHARE_ERROR_CODES: readonly ShareErrorCode[] = [
  "too_large",
  "too_many",
  "busy",
  "invalid",
  "expired",
  "failed",
]

/** The stash token from the URL, when it has the expected opaque shape. */
export function shareStashToken(search: string): string | null {
  const token = (new URLSearchParams(search).get(SHARE_STASH_PARAM) ?? "").trim()
  return /^[A-Za-z0-9_-]{20,128}$/.test(token) ? token : null
}

/** The BFF's redirect error code, when it is one we can explain. */
export function shareErrorFromSearch(search: string): ShareErrorCode | null {
  const code = new URLSearchParams(search).get(SHARE_ERROR_PARAM)
  switch (code) {
    case "too_large":
    case "too_many":
    case "busy":
    case "invalid":
      return code
    default:
      return null
  }
}

/** Files carried in router state by the `/share` redirect (unknown state is ignored). */
export function sharedFilesFromState(state: unknown): File[] {
  if (typeof state !== "object" || state === null) return []
  const files = (state as { sharedFiles?: unknown }).sharedFiles
  return Array.isArray(files) ? files.filter((file): file is File => file instanceof File) : []
}

/** Share error carried in router state (claim failure or BFF redirect). */
export function sharedErrorFromState(state: unknown): ShareErrorCode | null {
  if (typeof state !== "object" || state === null) return null
  const code = (state as { sharedError?: unknown }).sharedError
  return typeof code === "string" && (SHARE_ERROR_CODES as readonly string[]).includes(code)
    ? (code as ShareErrorCode)
    : null
}

/**
 * Reads the composed draft carried in router state by the `/share`
 * redirect (state is `unknown`: anything but a non-empty string is
 * ignored). The value is re-capped defensively so a crafted history
 * state can never exceed the documented total bound; an over-bound
 * value keeps the single trailing truncation marker inside that
 * bound. A legitimately composed draft (already bounded, marker
 * included) passes through unchanged.
 */
export function sharedDraftFromState(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null
  const draft = (state as { sharedDraft?: unknown }).sharedDraft
  if (typeof draft !== "string") return null
  const trimmedDraft = draft.trim()
  const draftPoints = [...trimmedDraft]
  if (draftPoints.length <= SHARE_TOTAL_LIMIT) {
    return trimmedDraft.length > 0 ? trimmedDraft : null
  }
  return `${draftPoints.slice(0, SHARE_TOTAL_LIMIT - 1).join("")}${SHARE_TRUNCATION_MARKER}`
}
