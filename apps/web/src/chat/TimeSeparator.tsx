import type { Message } from "@openchat/contracts"
import { useI18n, useT } from "../i18n/provider"

/** A gap longer than this between message groups starts a new time section. */
export const TIME_SEPARATOR_THRESHOLD_MS = 10 * 60_000

/**
 * The last moment a message is known to occupy: its start, or the end of a
 * finished tool step inside it. A long tool run must not look like idle time.
 */
function knownEnd(message: Message): number {
  let end = message.created > 0 ? message.created : 0
  for (const part of message.parts) {
    if (part.type === "tool" && typeof part.endedAt === "number") {
      end = Math.max(end, part.endedAt)
    }
  }
  return end
}

/**
 * Indexes of messages that open a new group after more than `threshold` ms.
 *
 * A group starts at a user or system message and keeps the assistant messages
 * that follow it, so one answer (including its tool steps) never splits into
 * several sections no matter how long it streams. Adjacent messages of a
 * streaming run are skipped as well, and an unknown timestamp (`0`) never
 * produces a separator. The gap is measured from the end of the previous
 * group, not from the start of its first message.
 */
export function timeSeparatorIndexes(
  messages: readonly Message[],
  threshold = TIME_SEPARATOR_THRESHOLD_MS,
): number[] {
  const indexes: number[] = []
  const first = messages[0]
  if (!first) return indexes
  let previous: Message = first
  let previousEnd = knownEnd(first)
  for (let index = 1; index < messages.length; index += 1) {
    const message = messages[index]
    if (!message) continue
    const end = knownEnd(message)
    // Assistant messages belong to the group opened before them.
    const streaming = message.status === "streaming" || previous.status === "streaming"
    if (message.role === "assistant" || streaming) {
      previousEnd = Math.max(previousEnd, end)
      previous = message
      continue
    }
    if (previousEnd > 0 && message.created > 0 && message.created - previousEnd > threshold) {
      indexes.push(index)
    }
    previousEnd = end
    previous = message
  }
  return indexes
}

/**
 * Locale-aware separator label: time only for today, date and time for older
 * groups, always through `Intl.DateTimeFormat` with the active locale.
 */
export function formatTimeSeparator(created: number, locale: string, now = Date.now()): string {
  const sameDay = new Date(created).toDateString() === new Date(now).toDateString()
  return new Intl.DateTimeFormat(
    locale,
    sameDay ? { timeStyle: "short" } : { dateStyle: "medium", timeStyle: "short" },
  ).format(created)
}

/** One time gap between message groups, read as a separator by assistive tech. */
export function TimeSeparator({ created }: { created: number }) {
  const t = useT()
  const { locale } = useI18n()
  const when = formatTimeSeparator(created, locale)
  return (
    <div
      role="separator"
      data-testid="transcript-time-separator"
      aria-label={t("chat.timeSeparatorLabel")}
      className="flex items-center gap-3 text-xs text-muted"
    >
      <span aria-hidden="true" className="h-px flex-1 bg-subtle" />
      <time dateTime={new Date(created).toISOString()}>{when}</time>
      <span aria-hidden="true" className="h-px flex-1 bg-subtle" />
    </div>
  )
}
