import { z } from "zod"

/** The persisted original input for one already-attempted ordinary message.
 * Never infer a new submission from the receipt, even when it is absent. */
const operationId = z.string().max(128).refine((value) => {
  const match = /^run-(0|[1-9]\d*)-[A-Za-z0-9_-]+$/.exec(value)
  return match?.[0] === value && BigInt(match[1]!) <= 9223372036854775807n
})
const whitespace = /\p{White_Space}/u
export const durableTextObservationInputSchema = z.strictObject({
  operationId,
  content: z.string().max(32_000).refine(value =>
    Array.from(value).some(character => !whitespace.test(character))),
  model: z.string().min(1).max(200).optional(),
})
export type DurableTextObservationInput = z.infer<typeof durableTextObservationInputSchema>

const noReceipt = z.strictObject({
  operationId,
  status: z.enum(["not-observed", "expired", "conflict"]),
})
const retainedReceipt = z.strictObject({
  operationId,
  status: z.enum(["started-or-unknown", "completed", "interrupted", "failed"]),
  receiptId: z.string().min(1).max(200),
  messageID: z.string().refine(value => /^[1-9]\d{0,15}$/.test(value) && Number.isSafeInteger(Number(value)) && String(Number(value)) === value),
})
export const durableTextObservationSchema = z.union([noReceipt, retainedReceipt])
export type DurableTextObservation = z.infer<typeof durableTextObservationSchema>
