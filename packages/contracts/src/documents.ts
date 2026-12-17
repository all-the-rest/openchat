/**
 * Wire contract for `POST /internal/documents` (issue #107). The MCP sidecar
 * sends one of two operations and a chat-relative template path; the BFF owns
 * the service token, the chat-file guards and artifact storage. Neither the
 * template bytes nor the generated PDF/DOCX bytes ever cross this boundary —
 * only the compact receipt and the names written into the chat folder.
 */

export type DocumentsJsonValue =
  | string
  | number
  | boolean
  | null
  | DocumentsJsonValue[]
  | { [key: string]: DocumentsJsonValue }

export interface DocumentsInternalRequest {
  /** Last key written by the caller, so an argument cannot redirect the op. */
  op: "fill" | "convert"
  /** `<sessionID>/files/<name>.docx|.dotx`, relative to `WORKSPACE_DIR/chats`. */
  templatePath: string
  values?: Record<string, DocumentsJsonValue>
  name?: string
}

/** One stored artifact card plus the files written beside the template. */
export interface DocumentsStoredFile {
  artifactID: string
  title: string
  filename: string
  mediaType: string
  bytes: number
  fileBytes: number
  files: string[]
}

export type DocumentsInternalResult =
  | ({ ok: true } & DocumentsStoredFile)
  | { ok: false; error: string }
