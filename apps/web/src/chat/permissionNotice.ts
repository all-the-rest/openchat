import type { EventEnvelope, Message } from "@openchat/contracts"
import { translate, type Locale, type MessageKey } from "../i18n"
import { createID } from "../lib/ids"
import { isPermissionDenial } from "./permissions"

/**
 * The one system line a denied approval produces. Split from `useChatSession`
 * so the hook stays inside the file-length gate and both transports (SSE and
 * live host) share the same deduplication rule.
 */
export function permissionDenialNotice(
  event: EventEnvelope,
  sessionID: string,
  locale: Locale,
  askedTools: Map<string, string>,
  notedRequests: Set<string>,
): Message | null {
  if (event.type !== "permission.replied") return null
  const data = event.data
  const requestID = typeof data.requestID === "string" ? data.requestID : ""
  const tool = askedTools.get(requestID)
  askedTools.delete(requestID)
  // One notice per request id, even when two transports deliver the same
  // reply; expiry/cancellation clear the card without a denial.
  if (requestID.length === 0 || !isPermissionDenial(data) || notedRequests.has(requestID)) {
    return null
  }
  notedRequests.add(requestID)
  const key: MessageKey = tool ? "chat.permissionDenied" : "chat.permissionDeniedGeneric"
  return {
    id: createID("msg"),
    sessionID,
    role: "system",
    parts: [{ type: "text", id: createID("part"), text: translate(locale, key, { tool: tool ?? "" }) }],
    created: event.created,
    status: "complete",
  }
}
