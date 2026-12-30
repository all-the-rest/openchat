import {
  TRANSCRIPT_PAGE_MAX_BYTES,
  type Message,
  type TranscriptPage,
  type TranscriptPageRequest,
} from "@openchat/contracts"
import { BackendError } from "./errors"

/** Mirror the Hans complete-turn contract without pretending the in-memory
 * fixture's storage is a remote database. Cursor anchors refer to actual
 * first rows, never numeric offsets that would drift after an append. */
export function fakeMessagePage(
  all: readonly Message[],
  { limit, before }: TranscriptPageRequest,
): TranscriptPage {
  const starts: number[] = []
  for (let i = 0; i < all.length; i++) {
    if (i === 0 || all[i]?.role === "user") starts.push(i)
  }
  const end = before === undefined
    ? starts.length
    : starts.findIndex((i) => all[i]?.id === before)
  if (end < 0) throw new BackendError("invalid", "Invalid transcript page cursor")
  if (end === 0) return { messages: [], nextBefore: null }
  const endRow = starts[end] ?? all.length
  let first = end
  // Measure each complete group only once; envelope/cursor overhead fits a
  // small reserved margin. The BFF checks the final exact JSON size too.
  let bytes = 1024
  while (first > 0 && end - first < limit) {
    const startRow = starts[first - 1]!
    const stopRow = starts[first] ?? all.length
    const groupBytes = Buffer.byteLength(JSON.stringify(all.slice(startRow, stopRow)), "utf8")
    if (bytes + groupBytes > TRANSCRIPT_PAGE_MAX_BYTES) {
      if (first === end) throw new BackendError("payload_too_large", "A transcript turn exceeds the page limit")
      break
    }
    bytes += groupBytes
    first--
  }
  const firstRow = starts[first]!
  return {
    messages: all.slice(firstRow, endRow),
    nextBefore: first === 0 ? null : all[firstRow]!.id,
  }
}
