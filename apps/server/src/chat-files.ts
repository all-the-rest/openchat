/**
 * `/api/sessions/:id/files` — the read, write and delete surface of one chat's
 * working directory. The store owns every path decision; these handlers only
 * translate a result into a status and never echo a filesystem path.
 */
import type { Context, Hono } from "hono"
import type { ChatFileInfo } from "@openchat/contracts"
import type { AppEnv } from "./app"
import type { ChatFileFailureReason } from "./chat-files-store"
import { isSafeFileName, isSafeSessionID } from "./chat-files-paths"
import { ChatFilesStore } from "./chat-files-store"
import type { EnvConfig } from "./env"
import { extensionMatches, sniffFile } from "./file-sniff"
import { jsonError, payloadTooLarge } from "./http"

const INVALID_SESSION = "Session id must be a single safe path segment"
const INVALID_NAME = "File name must be a single safe path segment"
const EMPTY = "File must not be empty"
const UNSUPPORTED = "This file type is not allowed"
const MISMATCH = "The file type does not match the file name"
const QUOTA_CHAT = "This chat's file quota is exhausted"
const QUOTA_TOTAL = "The workspace file quota is exhausted"
const CONFLICT = "A file with this name already exists"
const UNKNOWN = "Unknown file"
const UNKNOWN_SESSION = "Unknown chat"
const IO = "The file could not be stored"

/**
 * The BFF's proof that the caller owns this chat (#94, slice D). The file
 * routes bypass the host, so ownership cannot be left to it; the callback
 * answers from the session-owner registry (verified against the host when the
 * id is unknown). Absent only in isolated store tests.
 */
export type SessionAccess = (c: Context<AppEnv>, sessionID: string) => Promise<boolean>

/** RFC 6266/5987: an ASCII fallback plus the exact UTF-8 name. */
function contentDisposition(name: string): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, "_").replace(/["\\]/g, "_")
  const encoded = encodeURIComponent(name).replace(/'/g, "%27")
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`
}

function writeFailure(c: Context, reason: ChatFileFailureReason, maxBytes: number) {
  switch (reason) {
    case "invalid-session":
      return jsonError(c, 400, "invalid_session", INVALID_SESSION)
    case "invalid-name":
      return jsonError(c, 400, "invalid_name", INVALID_NAME)
    case "empty":
      return jsonError(c, 400, "empty_file", EMPTY)
    case "too-large":
      return payloadTooLarge(c, maxBytes)
    case "quota-chat":
      return jsonError(c, 413, "quota_exceeded", QUOTA_CHAT)
    case "quota-total":
      return jsonError(c, 413, "quota_exceeded", QUOTA_TOTAL)
    case "name-conflict":
      return jsonError(c, 409, "name_conflict", CONFLICT)
    case "io":
      return jsonError(c, 500, "internal_error", IO)
  }
}

/** Registers the session file routes; auth and the request guards already ran. */
export function registerChatFilesRoutes(
  app: Hono<AppEnv>,
  config: EnvConfig,
  sharedStore?: ChatFilesStore,
  canAccess?: SessionAccess,
): void {
  const store = sharedStore ?? new ChatFilesStore({
    workspaceDir: config.WORKSPACE_DIR,
    quotaPerChatBytes: config.WORKSPACE_QUOTA_PER_CHAT_BYTES,
    quotaTotalBytes: config.WORKSPACE_QUOTA_TOTAL_BYTES,
    maxFileBytes: config.WORKSPACE_MAX_FILE_BYTES,
  })

  /** A malformed id or name is the client's bug, not a missing file. */
  const rejected = (c: Context, sessionID: string, name?: string): Response | null => {
    if (!isSafeSessionID(sessionID)) {
      return jsonError(c, 400, "invalid_session", INVALID_SESSION)
    }
    if (name !== undefined && !isSafeFileName(name)) {
      return jsonError(c, 400, "invalid_name", INVALID_NAME)
    }
    return null
  }

  /**
   * A chat the caller does not own is answered exactly like a missing file:
   * the route must not confirm that another account's session id exists.
   */
  const denied = async (c: Context<AppEnv>, sessionID: string): Promise<Response | null> => {
    if (!canAccess || (await canAccess(c, sessionID))) return null
    return jsonError(c, 404, "session_unknown", UNKNOWN_SESSION)
  }

  app.get("/api/sessions/:id/files", async (c) => {
    c.header("Cache-Control", "no-store")
    const sessionID = c.req.param("id") ?? ""
    const invalid = rejected(c, sessionID)
    if (invalid) return invalid
    const forbidden = await denied(c, sessionID)
    if (forbidden) return forbidden
    return c.json({ files: await store.list(sessionID), quota: await store.usage(sessionID) })
  })

  app.get("/api/sessions/:id/files/:name", async (c) => {
    c.header("Cache-Control", "no-store")
    const sessionID = c.req.param("id") ?? ""
    const name = c.req.param("name") ?? ""
    const invalid = rejected(c, sessionID, name)
    if (invalid) return invalid
    const forbidden = await denied(c, sessionID)
    if (forbidden) return forbidden
    const found = await store.read(sessionID, name)
    if (!found) return jsonError(c, 404, "file_unknown", UNKNOWN)
    c.header("Content-Type", found.file.mime)
    c.header("Content-Length", String(found.bytes.byteLength))
    c.header("Content-Disposition", contentDisposition(found.file.displayName))
    c.header("X-Content-Type-Options", "nosniff")
    // Even an uploaded HTML or SVG file is a download, not a document on this
    // origin: no scripts, no subresources, no navigation (#192).
    c.header("Content-Security-Policy", "default-src 'none'; style-src 'unsafe-inline'; sandbox")
    return c.body(new Uint8Array(found.bytes))
  })

  /**
   * The body is the exact file bytes; the name travels in the query so a
   * `Content-Disposition` or multipart parser never sees untrusted input. The
   * route trusts `WORKSPACE_MAX_FILE_BYTES`; the node adapter and the request
   * guard cap the body at the same value before this handler runs. Magic bytes
   * decide the type: an extension that disagrees, markup or an unknown binary
   * is refused before the store sees the body.
   */
  app.post("/api/sessions/:id/files", async (c) => {
    c.header("Cache-Control", "no-store")
    const sessionID = c.req.param("id") ?? ""
    const name = c.req.query("name") ?? ""
    const invalid = rejected(c, sessionID, name)
    if (invalid) return invalid
    const forbidden = await denied(c, sessionID)
    if (forbidden) return forbidden
    const bytes = Buffer.from(await c.req.arrayBuffer())
    if (bytes.byteLength > config.WORKSPACE_MAX_FILE_BYTES) {
      return payloadTooLarge(c, config.WORKSPACE_MAX_FILE_BYTES)
    }
    const sniffed = sniffFile(bytes)
    if (!sniffed) {
      return jsonError(c, 415, "unsupported_media_type", UNSUPPORTED)
    }
    if (!extensionMatches(name, sniffed.kind)) {
      return jsonError(c, 415, "unsupported_media_type", MISMATCH)
    }
    const result = await store.write(sessionID, {
      name,
      bytes,
      origin: "upload",
      mime: sniffed.mime,
    })
    if (!result.ok) {
      return writeFailure(c, result.reason, config.WORKSPACE_MAX_FILE_BYTES)
    }
    return c.json(result.file satisfies ChatFileInfo, 201)
  })

  app.delete("/api/sessions/:id/files/:name", async (c) => {
    c.header("Cache-Control", "no-store")
    const sessionID = c.req.param("id") ?? ""
    const name = c.req.param("name") ?? ""
    const invalid = rejected(c, sessionID, name)
    if (invalid) return invalid
    const forbidden = await denied(c, sessionID)
    if (forbidden) return forbidden
    const result = await store.remove(sessionID, name)
    if (result === "not-found") return jsonError(c, 404, "file_unknown", UNKNOWN)
    return c.body(null, 204)
  })
}
