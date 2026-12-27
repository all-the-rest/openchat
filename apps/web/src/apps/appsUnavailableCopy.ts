// Mirrored by `apps_unavailable_copy.rs`.
const NOTE_COLUMNS = 20
const NOTE_LINE = 20

export const APPS_UNAVAILABLE_COPY_MIN_SEAT = 20
export const APPS_UNAVAILABLE_COPY_MAX_SEAT = 160

/** Returns the exact canvas height, or null when the DOM fallback must stay visible. */
export function appsUnavailableCopySeat(noteText: string): number | null {
  const required = NOTE_LINE * Math.max(1, Math.ceil([...noteText].length / NOTE_COLUMNS))
  return required > APPS_UNAVAILABLE_COPY_MAX_SEAT
    ? null
    : Math.max(APPS_UNAVAILABLE_COPY_MIN_SEAT, required)
}
