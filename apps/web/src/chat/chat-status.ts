import type { MessageKey } from "../i18n"
import type { ChatError, ChatSessionValue } from "./useChatSession"

type StatusSource = Pick<
  ChatSessionValue,
  "queued" | "submitting" | "streaming" | "stopped" | "lastAssistantStatus"
>

/** Composer status announced for the current chat run. */
export function chatStatusKey(chat: StatusSource): MessageKey {
  return chat.queued
    ? "chat.statusQueued"
    : chat.submitting
      ? "chat.statusSubmitting"
      : chat.streaming
        ? "chat.statusStreaming"
        : chat.stopped || chat.lastAssistantStatus === "stopped"
          ? "chat.statusStopped"
          : chat.lastAssistantStatus === "error"
            ? "chat.statusError"
            : "chat.statusReady"
}

const BANNER_KEYS: Partial<Record<Exclude<ChatError, null>, MessageKey>> = {
  sendPaused: "chat.pauseSendRefused",
  send: "chat.sendFailed",
  stop: "chat.stopFailed",
  cancel: "chat.cancelFailed",
  compact: "chat.compactFailed",
}

/** Visible error banner text for a failed chat action, or null. */
export function chatBannerMessage(
  error: ChatError,
  branchError: boolean,
  t: (key: MessageKey) => string,
): string | null {
  const key = error === null ? undefined : BANNER_KEYS[error]
  if (key) return t(key)
  return branchError ? t("chat.branchFailed") : null
}
