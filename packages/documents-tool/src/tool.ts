import type { DocumentsInternalRequest, DocumentsInternalResult } from "@openchat/contracts"
import { postDocuments } from "./bff"
import type { BffOptions } from "./bff"

/**
 * Tool dispatch. Each MCP tool maps 1:1 onto one internal `op`;
 * arguments become the rest of the request body. This is a thin client: the
 * BFF repeats validation with the chat-file guards and owns every byte.
 */

export type ToolDeps = BffOptions

type DocumentsOp = "fill" | "convert" | "html_pdf" | "list_assets"

export const TOOL_OPS: Record<string, DocumentsOp> = {
  documents_fill: "fill",
  documents_convert: "convert",
  documents_html_to_pdf: "html_pdf",
  documents_list_assets: "list_assets",
}

export type DocumentsToolResult =
  | { ok: true; result: DocumentsInternalResult }
  | { ok: false; error: string }

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/**
 * Build the `POST /internal/documents` body. Arguments are spread first and
 * `op` is written last so a stray key in the arguments cannot redirect the
 * call to the other operation. No path or value is inspected here.
 */
export function buildDocumentsRequest(name: string, args: unknown): DocumentsInternalRequest | null {
  const op = TOOL_OPS[name]
  if (op === undefined) return null
  const a = isRecord(args) ? args : {}
  return { ...a, op } as unknown as DocumentsInternalRequest
}

/** Dispatch one tool call through the BFF, returning its compact result. */
export async function callDocumentsTool(
  name: string,
  args: unknown,
  deps: ToolDeps,
): Promise<DocumentsToolResult> {
  const request = buildDocumentsRequest(name, args)
  if (request === null) {
    return { ok: false, error: `internal: unknown documents tool ${name}` }
  }
  const posted = await postDocuments(deps, request)
  if (!posted.ok) return { ok: false, error: posted.error }
  return { ok: true, result: posted.result }
}
