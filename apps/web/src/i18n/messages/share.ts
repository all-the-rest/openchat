/**
 * Chat share links (#58): the owner's share panel and the anonymous view.
 *
 * Explicit ids keep the public `t("key")` API stable; the German text lives in
 * `src/locales/de/messages.po`.
 */
import { msg } from "@lingui/core/macro"

export const share = {
  "share.trigger": msg({ id: "share.trigger", message: "Share chat" }),
  "share.panelLabel": msg({ id: "share.panelLabel", message: "Share this chat" }),
  "share.loading": msg({ id: "share.loading", message: "Loading…" }),
  "share.noLink": msg({ id: "share.noLink", message: "This chat is not shared yet." }),
  "share.create": msg({ id: "share.create", message: "Create a share link" }),
  "share.activeUntil": msg({ id: "share.activeUntil", message: "Shared until {date}." }),
  "share.urlLabel": msg({ id: "share.urlLabel", message: "Share link" }),
  "share.urlOnce": msg({ id: "share.urlOnce", message: "The link is shown only once. Rotate it to get a new one." }),
  "share.copy": msg({ id: "share.copy", message: "Copy" }),
  "share.copied": msg({ id: "share.copied", message: "Copied" }),
  "share.rotate": msg({ id: "share.rotate", message: "Rotate link" }),
  "share.revoke": msg({ id: "share.revoke", message: "Revoke link" }),
  "share.actionFailed": msg({ id: "share.actionFailed", message: "The share action failed." }),
  "share.retry": msg({ id: "share.retry", message: "Retry" }),
  "share.expiresNote": msg({ id: "share.expiresNote", message: "This link expires on {date}." }),
  "share.readOnly": msg({ id: "share.readOnly", message: "Read-only view. Messages are shown as text without tools or attachments." }),
  "share.roleUser": msg({ id: "share.roleUser", message: "You" }),
  "share.roleAssistant": msg({ id: "share.roleAssistant", message: "Assistant" }),
  "share.unknownTitle": msg({ id: "share.unknownTitle", message: "This link is not available" }),
  "share.unknownBody": msg({ id: "share.unknownBody", message: "It may have expired or been revoked, or the chat was deleted." }),
  "share.loadFailed": msg({ id: "share.loadFailed", message: "The shared chat could not be loaded." }),
} as const
