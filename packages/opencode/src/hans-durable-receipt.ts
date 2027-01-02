import { BackendError } from "./errors"
import { HansHttpError, type HansClient } from "./hans-client"
import { asRecord, boundedId } from "./hans-records"

import type { DurableTextObservation, DurableTextObservationInput } from "@openchat/contracts"
export type { DurableTextObservation, DurableTextObservationInput } from "@openchat/contracts"

export async function durableTextReceiptObservationSupported(client: HansClient): Promise<boolean> {
  const record = asRecord(await client.requestJson<unknown>("GET", "/api/health"))
  return record?.ok === true && record.durableTextSubmission === true && record.durableTextReceiptObservation === true
}

/**
 * Observe the owner-scoped Hans receipt, never submit or replay a turn.
 * In particular, "not-observed" is point-in-time evidence, not permission to resend.
 */
export async function observeHansDurableText(client: HansClient, sessionID: string, input: DurableTextObservationInput): Promise<DurableTextObservation> {
  const { operationId, content, model } = input
  const operation = /^run-(0|[1-9]\d*)-[A-Za-z0-9_-]+$/.exec(operationId)
  // All Unicode White_Space characters fit in one UTF-16 code unit.
  const whitespace = /\p{White_Space}/u
  let start = 0
  let end = content.length
  while (start < end && whitespace.test(content.charAt(start))) start++
  while (end > start && whitespace.test(content.charAt(end - 1))) end--
  const canonical = content.slice(start, end)
  const payload = { delivery: "durable", operationId, content, ...(model === undefined ? {} : { model }) }
  const encoder = new TextEncoder()
  // The host owns the timestamp and freshness policy. Send the original body
  // verbatim, not a renormalized message or newly generated retry id.
  if (!operation || operation[1] === undefined || operation[0] !== operationId || operationId.length > 128 ||
      BigInt(operation[1]) > 9223372036854775807n || client.sanitize(operationId) !== operationId ||
      !canonical || encoder.encode(canonical).length > 128 * 1024 ||
      (model !== undefined && model.length === 0) || encoder.encode(JSON.stringify(payload)).length > 1024 * 1024) {
    throw new BackendError("invalid", "Invalid durable text observation")
  }
  let raw: unknown
  try {
    raw = await client.requestJson<unknown>("POST", `/api/sessions/${encodeURIComponent(sessionID)}/messages/receipt`, payload)
  } catch (error) {
    if (error instanceof HansHttpError && error.status === 409 && error.tag === "ReceiptExpired") return { operationId, status: "expired" }
    if (error instanceof HansHttpError && error.status === 409 && error.tag === "ReceiptConflict") return { operationId, status: "conflict" }
    throw error
  }
  const r = asRecord(raw)
  const invalid = () => new BackendError("unavailable", "Hans returned an invalid durable receipt")
  if (!r || r.delivery !== "durable" || r.operationId !== operationId) throw invalid()
  if (r.status === "not-observed") {
    if (r.id !== undefined || r.messageId !== undefined) throw invalid()
    return { operationId, status: "not-observed" }
  }
  if (r.status !== "started-or-unknown" && r.status !== "completed" && r.status !== "interrupted" && r.status !== "failed") throw invalid()
  if (typeof r.id !== "string" || !boundedId(r.id) || client.sanitize(r.id) !== r.id ||
      typeof r.messageId !== "number" || !Number.isSafeInteger(r.messageId) || r.messageId <= 0) throw invalid()
  return { operationId, status: r.status, receiptId: r.id, messageID: String(r.messageId) }
}
