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
 */
export const SHARE_TITLE_LIMIT = 200
export const SHARE_TEXT_LIMIT = 4000
export const SHARE_URL_LIMIT = 2048
export const SHARE_TOTAL_LIMIT = 6000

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
 * - a url already present as a substring of the title or the text is not
 *   repeated on its own line (dedup is decided on the trimmed, uncapped
 *   values, so truncating a long url cannot resurrect a duplicate);
 * - each part is then capped (see the limits above), joined, and the
 *   whole draft capped at `SHARE_TOTAL_LIMIT` code points;
 * - all-empty input composes to `""` (the caller redirects to the plain
 *   landing page instead of filling an empty draft).
 */
export function composeSharedText(input: ShareTargetInput): string {
  const title = trimmed(input.title)
  const text = trimmed(input.text)
  const url = trimmed(input.url)

  const parts: string[] = []
  if (title && title !== text) parts.push(capByCodePoints(title, SHARE_TITLE_LIMIT))
  if (text) parts.push(capByCodePoints(text, SHARE_TEXT_LIMIT))
  if (url && !title.includes(url) && !text.includes(url)) {
    parts.push(capByCodePoints(url, SHARE_URL_LIMIT))
  }
  return capByCodePoints(parts.join("\n\n"), SHARE_TOTAL_LIMIT)
}

/** The full GET share-target pipeline: query string in, draft text out. */
export function sharedTextFromSearch(search: string): string {
  return composeSharedText(parseShareTarget(search))
}

/**
 * Reads the composed draft carried in router state by the `/share`
 * redirect (state is `unknown`: anything but a non-empty string is
 * ignored). The value is re-capped defensively so a crafted history
 * state can never exceed the documented total bound.
 */
export function sharedDraftFromState(state: unknown): string | null {
  if (typeof state !== "object" || state === null) return null
  const draft = (state as { sharedDraft?: unknown }).sharedDraft
  if (typeof draft !== "string") return null
  const bounded = capByCodePoints(draft.trim(), SHARE_TOTAL_LIMIT)
  return bounded.length > 0 ? bounded : null
}
