import { ApiError } from "../api/transport"

/** Bounded plain-text rendering of a handoff detail (host-sanitized already). */
export function detailText(detail: unknown): string {
  const text =
    typeof detail === "string" ? detail : detail === null ? "" : JSON.stringify(detail)
  return text.length > 500 ? `${text.slice(0, 500)}…` : text
}

/** Seconds to show for a 429 decision failure, with the neutral fallback. */
export function retrySeconds(error: unknown): number | undefined {
  return error instanceof ApiError && error.status === 429
    ? (error.retryAfter ?? 60)
    : undefined
}
