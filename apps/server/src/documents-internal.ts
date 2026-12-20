import type { Hono } from "hono"
import type { DocumentsInternalResult } from "@openchat/contracts"
import { buildFileArtifact } from "@openchat/python-tool/render"
import type { DocumentsClient } from "@openchat/python-tool/documents-client"
import { readTemplate, templateParts } from "@openchat/python-tool/template"
import { writeChatOutputs } from "@openchat/python-tool/chat-output"
import {
  validateDocumentsConvert,
  validateDocumentsFill,
} from "@openchat/python-tool/validate-documents"
import type { DocumentsJsonValue } from "@openchat/contracts"
import {
  ARTIFACT_MAX_BYTES,
  MAX_FILE_BYTES,
  MAX_TITLE,
} from "@openchat/python-tool/limits"
import { INTERNAL_PRINCIPAL_SCOPES } from "@openchat/contracts/internal-principal"
import type { AppEnv } from "./app"
import { bearerMatches, hasJsonContentType } from "./bearer"
import {
  ownsSession,
  readInternalPrincipal,
  runAsPrincipal,
  PRINCIPAL_FOREIGN_SESSION_MESSAGE,
} from "./internal-principal"
import type { PrincipalAccounts, PrincipalOwners } from "./internal-principal"
import type { EnvConfig } from "./env"
import { BODY_TOO_LARGE, INVALID_JSON, jsonError, payloadTooLarge, readJson } from "./http"
import { clientAddress } from "./middleware"
import { ArtifactStore } from "./artifacts-store"
import { FixedWindowThrottle } from "./throttle"

/**
 * `POST /internal/documents` (issue #107): the BFF-side half of the documents
 * MCP tools. The sidecar sends an operation, a chat-relative template path and
 * placeholder values; no template or output byte ever passes through the MCP
 * call. This route repeats the python tool's validation, reads the template
 * through its symlink-safe resolver, calls the headless service with the
 * server-only token, writes DOCX/PDF beside the template and stores artifact
 * cards through the same `ArtifactStore` the public routes use.
 *
 * Like the other `/internal/*` routes it sits outside `/api/*`, so the session
 * guards never run: the bearer token is the whole authentication.
 */

export const INTERNAL_DOCUMENTS_PATH = "/internal/documents"
/** Matches the shared MCP HTTP transport's JSON-RPC body cap. */
export const DOCUMENTS_BODY_MAX_BYTES = 4 * 1024 * 1024
/** One caller cannot flood the service's single LibreOffice job slot. */
export const DOCUMENTS_OP_LIMIT = 20
export const DOCUMENTS_OP_WINDOW_MS = 60_000

const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
const PDF_MIME = "application/pdf"
const UNAVAILABLE_MESSAGE = "Documents are not configured"
const TOO_MANY_MESSAGE = "Too many documents operations"
const INVALID_BODY_MESSAGE = "body must be a JSON object"

type Checked<T> = { ok: true; value: T } | { ok: false; error: string }

interface DocumentsInput {
  templatePath: string
  values?: Record<string, DocumentsJsonValue>
  name?: string
}

interface ValidatedRequest {
  op: "fill" | "convert"
  input: DocumentsInput
}

interface CardReceipt {
  artifactID: string
  title: string
  filename: string
  mediaType: string
  bytes: number
  fileBytes: number
}

function ok<T>(value: T): Checked<T> {
  return { ok: true, value }
}

function fail<T>(error: string): Checked<T> {
  return { ok: false, error }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
}

/** Stable, fixed errors only: no upstream body or store reason is echoed. */
function validateRequest(body: unknown): Checked<ValidatedRequest> {
  if (!isRecord(body)) return fail(INVALID_BODY_MESSAGE)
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
  return fail("op must be fill or convert")
}

interface CardPlan {
  title: string
  html: string
  filename: string
  mediaType: string
  fileBytes: number
}

/** Validate and wrap one card without writing anything yet. */
function planCard(
  title: string,
  filename: string,
  mediaType: string,
  bytes: Uint8Array,
): Checked<CardPlan> {
  if (bytes.byteLength > MAX_FILE_BYTES) {
    return fail("size: the generated document exceeds the artifact limit")
  }
  const capped = [...title].slice(0, MAX_TITLE).join("")
  const html = buildFileArtifact({
    title: capped,
    filename,
    mediaType,
    data: Buffer.from(bytes),
  })
  if (Buffer.byteLength(html, "utf8") > ARTIFACT_MAX_BYTES) {
    return fail("size: the wrapped document exceeds the artifact limit")
  }
  return ok({ title: capped, html, filename, mediaType, fileBytes: bytes.byteLength })
}

/** Store one planned card directly; no loopback HTTP call to the BFF. */
async function storeCard(
  store: ArtifactStore,
  plan: CardPlan,
): Promise<Checked<CardReceipt>> {
  const created = await store.create({ title: plan.title, html: plan.html })
  if (!created.ok) return fail("internal: the artifact card could not be stored")
  return ok({
    artifactID: created.artifact.id,
    title: created.artifact.title,
    filename: plan.filename,
    mediaType: plan.mediaType,
    bytes: created.artifact.bytes,
    fileBytes: plan.fileBytes,
  })
}

export interface DocumentsInternalRouteDeps {
  config: EnvConfig
  /** Same store as the public artifact routes: one layout, one card format. */
  store: ArtifactStore
  /** Client of the headless service; built from the server-only config. */
  documents: DocumentsClient
  /** Injected clock for tests. */
  now?: () => number
  /** Injected throttle, so tests need not wait a full window. */
  throttle?: FixedWindowThrottle
  /** Session → principal registry for the template's chat folder. */
  sessionOwners?: PrincipalOwners
  /** Account lookup for an asserted principal. */
  accounts?: PrincipalAccounts
  /** Injected clock for the principal's timestamp window. */
  principalNow?: () => number
}

/** Run one validated operation, returning a compact, token-free result. */
async function dispatch(
  deps: DocumentsInternalRouteDeps,
  request: ValidatedRequest,
): Promise<DocumentsInternalResult> {
  const { config } = deps
  const workspaceDir = config.WORKSPACE_DIR
  if (!workspaceDir) return { ok: false, error: "templatePath: WORKSPACE_DIR is not configured" }
  const template = await readTemplate(workspaceDir, request.input.templatePath)
  if (!template.ok) return { ok: false, error: template.error }
  const base64 = Buffer.from(template.bytes).toString("base64")
  const name = request.input.name ?? "document"

  if (request.op === "fill") {
    const filled = await deps.documents.fill({
      template: base64,
      values: request.input.values ?? {},
      name,
    })
    if (!filled.ok) return { ok: false, error: filled.error }
    const title = request.input.name ?? "Filled template"
    // Plan both cards before any write, so a rejected size never leaves
    // half of the operation on disk.
    const docxPlan = planCard(title, filled.value.docxName, DOCX_MIME, filled.value.docx)
    if (!docxPlan.ok) return { ok: false, error: docxPlan.error }
    const pdfPlan = planCard(title, filled.value.pdfName, PDF_MIME, filled.value.pdf)
    if (!pdfPlan.ok) return { ok: false, error: pdfPlan.error }
    const written = await writeChatOutputs(workspaceDir, request.input.templatePath, request.input.name, [
      { name: filled.value.docxName, bytes: filled.value.docx },
      { name: filled.value.pdfName, bytes: filled.value.pdf },
    ])
    if (!written.ok) return { ok: false, error: written.error }
    const docx = await storeCard(deps.store, docxPlan.value)
    if (!docx.ok) return { ok: false, error: docx.error }
    const pdf = await storeCard(deps.store, pdfPlan.value)
    if (!pdf.ok) return { ok: false, error: pdf.error }
    return { ok: true, ...docx.value, files: written.names }
  }

  const converted = await deps.documents.convert({ document: base64, name })
  if (!converted.ok) return { ok: false, error: converted.error }
  const pdfPlan = planCard(
    request.input.name ?? "Converted document",
    converted.value.pdfName,
    PDF_MIME,
    converted.value.pdf,
  )
  if (!pdfPlan.ok) return { ok: false, error: pdfPlan.error }
  const written = await writeChatOutputs(workspaceDir, request.input.templatePath, request.input.name, [
    { name: converted.value.pdfName, bytes: converted.value.pdf },
  ])
  if (!written.ok) return { ok: false, error: written.error }
  const stored = await storeCard(deps.store, pdfPlan.value)
  if (!stored.ok) return { ok: false, error: stored.error }
  return { ok: true, ...stored.value, files: written.names }
}

/**
 * Registers the internal documents route. Authentication comes before the
 * budget and before any body read; a wrong token cannot consume the serial
 * LibreOffice capacity the agent needs.
 */
export function registerDocumentsInternalRoute(
  app: Hono<AppEnv>,
  deps: DocumentsInternalRouteDeps,
): void {
  const { config } = deps
  const token = config.DOCUMENTS_INTERNAL_TOKEN
  const throttle =
    deps.throttle ??
    new FixedWindowThrottle({
      limit: DOCUMENTS_OP_LIMIT,
      windowMs: DOCUMENTS_OP_WINDOW_MS,
      now: deps.now,
    })

  app.post(INTERNAL_DOCUMENTS_PATH, async (c) => {
    c.header("Cache-Control", "no-store")
    if (token.length === 0 || !config.DOCUMENTS_TOKEN) {
      return jsonError(c, 503, "documents_unavailable", UNAVAILABLE_MESSAGE)
    }
    if (!bearerMatches(c.req.header("authorization"), token)) {
      return jsonError(c, 401, "unauthorized", "Authentication required")
    }
    const decision = readInternalPrincipal((name) => c.req.header(name), {
      config,
      token,
      scope: INTERNAL_PRINCIPAL_SCOPES.documents,
      accounts: deps.accounts,
      now: deps.principalNow,
    })
    if (!decision.ok) return jsonError(c, decision.status, decision.code, decision.message)
    if (!hasJsonContentType(c.req.header("content-type"))) {
      return jsonError(c, 415, "unsupported_media_type", "Content-Type must be application/json")
    }
    const address = clientAddress(c, config.TRUST_PROXY)
    const status = throttle.check(address)
    if (status.limited) {
      c.header("Retry-After", String(status.retryAfterSeconds))
      return jsonError(c, 429, "too_many_requests", TOO_MANY_MESSAGE)
    }
    // Count every authenticated request, so a flood of refused or oversized
    // bodies cannot bypass the budget the serial service slot needs.
    throttle.record(address)

    const body = await readJson(c, DOCUMENTS_BODY_MAX_BYTES)
    if (body === BODY_TOO_LARGE) return payloadTooLarge(c, DOCUMENTS_BODY_MAX_BYTES)
    if (body === INVALID_JSON) return jsonError(c, 400, "documents_invalid", INVALID_BODY_MESSAGE)
    const checked = validateRequest(body)
    // Argument refusals carry a fixed, model-facing line. They stay a compact
    // result (like the python tool's) so the sidecar can forward the exact
    // instruction instead of replacing it with a generic status message.
    if (!checked.ok) return c.json({ ok: false, error: checked.error } satisfies DocumentsInternalResult)

    // The template path names the chat folder the BFF will write into: it must
    // belong to the asserted principal, or A could fill a template into B's chat.
    const parts = templateParts(checked.value.input.templatePath)
    if (decision.principal && !ownsSession(deps.sessionOwners, parts?.sessionID, decision.principal)) {
      return jsonError(c, 403, "principal_mismatch", PRINCIPAL_FOREIGN_SESSION_MESSAGE)
    }
    const result = await runAsPrincipal(decision.principal, () => dispatch(deps, checked.value))
    return c.json(result)
  })
}
