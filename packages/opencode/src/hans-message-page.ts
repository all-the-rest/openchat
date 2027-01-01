import type { TranscriptPage, TranscriptPageRequest } from "@openchat/contracts"
import { BackendError } from "./errors"
import { HansClient, HansHttpError } from "./hans-client"
import { asRecord } from "./hans-records"
import { normalizeMessages } from "./hans-normalize"

const CURSOR = /^[1-9][0-9]{0,18}$/

export async function listHansMessagePage(
  client: HansClient,
  sessionID: string,
  page: TranscriptPageRequest,
): Promise<TranscriptPage> {
  // Explicit capability negotiation; no ambiguous fallback from an absent
  // endpoint to the legacy unbounded 1000-row session projection.
  const health = asRecord(await client.requestJson<unknown>("GET", "/api/health"))
  if (health?.transcriptPagination !== true) {
    throw new BackendError("unsupported", "Hans does not support transcript pagination")
  }
  if (page.before !== undefined && !CURSOR.test(page.before)) {
    throw new BackendError("invalid", "Invalid transcript page cursor")
  }
  const query = new URLSearchParams({ limit: String(page.limit) })
  if (page.before !== undefined) query.set("before", page.before)
  let raw: unknown
  try {
    raw = await client.requestJson<unknown>(
      "GET", `/api/sessions/${encodeURIComponent(sessionID)}/messages?${query}`,
    )
  } catch (error) {
    if (error instanceof HansHttpError && error.status === 413) {
      throw new BackendError("payload_too_large", "A transcript turn exceeds the page limit")
    }
    throw error
  }
  const response = asRecord(raw)
  const next = response?.nextBefore
  if (!Array.isArray(response?.messages)
    || !(next === null || (typeof next === "string" && CURSOR.test(next)))
    || (typeof next === "string" && page.before !== undefined && BigInt(next) >= BigInt(page.before))) {
    throw new BackendError("unavailable", "Hans returned an invalid transcript page")
  }
  const messages = normalizeMessages(response.messages, sessionID, client.sanitize)
  if (page.before !== undefined) {
    for (const message of messages) {
      for (const part of message.parts) {
        if (part.type === "tool" && part.generatedOutput) part.generatedOutputBefore = page.before
      }
    }
  }
  return { messages, nextBefore: next }
}
