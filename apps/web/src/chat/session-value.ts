import type { PageError } from "./message-pages"
import type { CompactionNotice, InboxEntry, Message, MessageStatus, TokenUsage } from "@openchat/contracts"

/** Public value shape of the chat-session hook, kept beside it to stay readable. */
export type ChatError = "load" | "send" | "sendPaused" | "stop" | "cancel" | "compact" | null

export interface ChatSessionValue {
  messages: Message[]
  loading: boolean
  /** True once this session's transcript has been read at least once. */
  ready: boolean
  nextBefore: string | null
  olderLoading: boolean
  olderError: PageError | null
  historyError: PageError | null
  loadOlder: () => Promise<void>
  error: ChatError
  submitting: boolean
  streaming: boolean
  stopped: boolean
  running: boolean
  /** A prompt was accepted into the queue of the active run (spec 10 B). */
  queued: boolean
  /** Pending turns restored from the inbox or announced by the event stream. */
  inbox: InboxEntry[]
  /** The last token usage the host reported for this session. */
  usage: TokenUsage | null
  /** Compaction attempts observed in this session, oldest first. */
  compactions: CompactionNotice[]
  lastAssistantStatus: MessageStatus | null
  canRetry: boolean
  send: (text: string) => Promise<void>
  stop: () => Promise<void>
  /** Asks the host to compact now; the event stream renders the outcome. */
  compactNow: () => Promise<void>
  /** Drops a failed section and asks for compaction again. */
  retryCompaction: (noticeID: string) => Promise<void>
  /** Drops one pending turn from the host queue. */
  cancelQueued: (messageID: string) => Promise<void>
  reload: (options?: { silent?: boolean }) => Promise<void>
  /** Asks the assistant to continue a stopped or completed answer. */
  continueRun: () => Promise<void>
  /** Re-sends the text of the most recent user message. */
  retryLast: () => Promise<void>
  clearError: () => void
}
