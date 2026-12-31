/** Stable document operation validation, independent of I/O. */
import type { DocumentImageRef, DocumentsJsonValue } from "@openchat/contracts"
import { validateDocumentsConvert, validateDocumentsFill } from "@openchat/python-tool/validate-documents"
import { isSafeFileName } from "./chat-files-paths"

export const INVALID_BODY_MESSAGE = "body must be a JSON object"

export type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

interface DocumentsInput {
  templatePath: string
  values?: Record<string, DocumentsJsonValue>
  name?: string
}

export const MAX_ASSET_BYTES = 2 * 1024 * 1024
const MAX_ASSET_TOTAL = 4 * 1024 * 1024
export const ASSET_LIST_LIMIT = 50
export const ASSET_ERROR = "assets: selected file missing, changed or invalid"

interface HtmlPdfInput { sessionID: string; html: string; name: string; assets: DocumentImageRef[] }
export type ValidatedRequest = { op: "fill" | "convert"; input: DocumentsInput }
  | { op: "html_pdf"; input: HtmlPdfInput }
  | { op: "list_assets"; input: { sessionID: string; after?: string } }

export function ok<T>(value: T): Checked<T> {
  return { ok: true, value }
}

export function fail<T>(error: string): Checked<T> {
  return { ok: false, error }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

function validateAssets(value: unknown): Checked<DocumentImageRef[]> {
  if (value === undefined) return ok([])
  if (!Array.isArray(value) || value.length > 4) return fail("assets: select at most four PNG or JPEG files")
  const refs: DocumentImageRef[] = []
  let total = 0
  for (const ref of value) {
    if (!isRecord(ref) || Object.keys(ref).some(key => !["key", "name", "sha256", "mime", "size"].includes(key)) ||
      typeof ref.key !== "string" || !/^[A-Za-z0-9][A-Za-z0-9_-]{0,31}$/.test(ref.key) ||
      typeof ref.name !== "string" || !isSafeFileName(ref.name) ||
      typeof ref.sha256 !== "string" || !/^[0-9a-f]{64}$/.test(ref.sha256) ||
      (ref.mime !== "image/png" && ref.mime !== "image/jpeg") ||
      typeof ref.size !== "number" || !Number.isSafeInteger(ref.size) || ref.size < 1 || ref.size > MAX_ASSET_BYTES ||
      refs.some(previous => previous.key === ref.key)) return fail(ASSET_ERROR)
    total += ref.size
    if (total > MAX_ASSET_TOTAL) return fail("assets: combined image size exceeds 4 MiB")
    refs.push({ key: ref.key, name: ref.name, sha256: ref.sha256, mime: ref.mime, size: ref.size })
  }
  return ok(refs)
}

/** Stable, fixed errors only: no upstream body or store reason is echoed. */
export function validateRequest(body: unknown): Checked<ValidatedRequest> {
  if (!isRecord(body)) return fail(INVALID_BODY_MESSAGE)
  if (body.op === "list_assets") {
    if (Object.keys(body).some(key => !["op", "sessionID", "after"].includes(key))) return fail("input: unknown field")
    if (typeof body.sessionID !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(body.sessionID)) return fail("sessionID: invalid chat ID")
    if (body.after !== undefined && (typeof body.after !== "string" || !isSafeFileName(body.after))) return fail("after: invalid filename")
    return ok({ op: "list_assets", input: { sessionID: body.sessionID, after: body.after } })
  }
  if (body.op === "html_pdf") {
    if (Object.keys(body).some((key) => !["op", "sessionID", "html", "name", "assets"].includes(key))) return fail("input: unknown field")
    if (typeof body.sessionID !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/.test(body.sessionID)) return fail("sessionID: invalid chat ID")
    if (typeof body.html !== "string" || !body.html.trim() || Buffer.byteLength(body.html, "utf8") > 200_000) return fail("html: must contain 1–200,000 UTF-8 bytes")
    const name = body.name ?? "document"
    if (typeof name !== "string" || !/^[A-Za-z0-9][A-Za-z0-9 _.-]{0,119}$/.test(name) || name.includes("..") || /\.pdf$/i.test(name)) return fail("name: invalid filename stem")
    const assets = validateAssets(body.assets)
    if (!assets.ok) return assets
    if ([...body.html.matchAll(/bloodpdf:\/\/asset-([A-Za-z0-9_-]+)/g)].some(match => !assets.value.some(ref => ref.key === match[1]))) return fail(ASSET_ERROR)
    return ok({ op: "html_pdf", input: { sessionID: body.sessionID, html: body.html, name, assets: assets.value } })
  }
  const args: Record<string, unknown> = { templatePath: body.templatePath }
  if (body.values !== undefined) args.values = body.values
  if (body.name !== undefined) args.name = body.name
  if (body.op === "fill") {
    const checked = validateDocumentsFill(args)
    if (!checked.ok) return fail(checked.error)
    return ok({ op: "fill", input: checked.value.value })
  }
  if (body.op === "convert") {
    const checked = validateDocumentsConvert(args)
    if (!checked.ok) return fail(checked.error)
    return ok({ op: "convert", input: checked.value.value })
  }
  return fail("op must be fill, convert, html_pdf or list_assets")
}
