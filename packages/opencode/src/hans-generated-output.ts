import { generatedOutputSchema, type GeneratedOutput } from "@openchat/contracts"
import { asRecord } from "./hans-records"

/** Read only typed metadata on the authoritative successful tool result. */
export function readHansGeneratedOutput(
  raw: unknown,
  sanitize: (s: string) => string,
): GeneratedOutput | undefined {
  const row = asRecord(raw)
  if (!row || row.role !== "tool" || row.ok !== true ||
      (row.name !== "code" && row.name !== "document")) return undefined
  const metadata = asRecord(row.metadata)
  const parsed = generatedOutputSchema.safeParse(metadata?.generatedOutput)
  if (!parsed.success) return undefined
  const ref = parsed.data
  if (sanitize(ref.id) !== ref.id || sanitize(ref.sha256) !== ref.sha256 ||
      sanitize(ref.displayName) !== ref.displayName) return undefined
  return ref
}
