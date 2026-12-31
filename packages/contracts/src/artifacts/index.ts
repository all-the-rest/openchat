/**
 * Artifacts: one self-contained HTML document, stored by content and served
 * from a separate origin over a signed, short-lived URL. See
 * `docs/architecture/04-artifact-sandbox.md` and
 * `docs/implementation/09-artifacts.md`.
 */

import type { ArtifactDocumentSummary } from "./document"

export { ARTIFACT_MAX_BYTES, ARTIFACT_TITLE_MAX } from "./limits"

/** Largest `code` input of `openchat_app_write`: one plain JavaScript module, 64 KiB. */
export const ARTIFACT_CODE_MAX_BYTES = 65_536

/** Largest `css` input of `openchat_app_write`: 32 KiB, inlined into one style. */
export const ARTIFACT_CSS_MAX_BYTES = 32_768

/**
 * Signed-URL lifetime: 15 minutes, the ceiling from the sandbox design. A URL
 * is minted fresh on every read, so a client never holds a stale one.
 */
export const ARTIFACT_URL_TTL_SECONDS = 900

export type { ArtifactKind } from "./mime"
export * from "./document"

/** Stored metadata of one artifact. The id is the SHA-256 of the bytes. */
export interface ArtifactMeta {
  /** 64 lowercase hex characters: the SHA-256 of the stored document. */
  id: string
  /** Plain text, already sanitised and capped at `ARTIFACT_TITLE_MAX`. */
  title: string
  /** Size of the stored document in bytes. */
  bytes: number
  /** ISO 8601 timestamp of the first write; a repeat write keeps it. */
  createdAt: string
  /**
   * MIME sniffed from the bytes at write time. Absent on documents written by
   * the first storage slice, which the UI treats as HTML.
   */
  mime?: string
  /**
   * Lineage summary of the newest record for these bytes. Absent on legacy
   * directories and on blobs with no `document.json`; additive only.
   */
  document?: ArtifactDocumentSummary
}

/**
 * Result of `POST /api/artifacts` and of both read routes: the stored metadata
 * plus a freshly minted URL.
 */
export interface ArtifactResponse extends ArtifactMeta {
  /** Absolute signed URL on the artifact host. */
  url: string
  /** ISO 8601 expiry of `url`; request a fresh one afterwards. */
  expiresAt: string
}

/** Body of `POST /api/artifacts`: one complete HTML document. */
export interface ArtifactCreateRequest {
  /** Plain text; trimmed, control characters replaced, capped at 120. */
  title: string
  /** The stored bytes; must start with `<!doctype html` or `<html`. */
  html: string
}

/**
 * Body of `POST /internal/artifacts`, the bearer-authenticated route the MCP
 * tool posts to. The tool has already validated and compiled the document, so
 * the route applies the same store validation and nothing else.
 */
export type ArtifactInternalCreateRequest = ArtifactCreateRequest

/**
 * Receipt of `POST /internal/artifacts` and of `openchat_app_write`. It carries
 * no URL: the tool never re-emits the document or hands a signed link to the
 * model.
 */
export interface ArtifactWriteReceipt {
  /** 64 lowercase hex characters: the SHA-256 of the stored document. */
  artifactID: string
  /** The stored title, after store sanitisation. */
  title: string
  /** Size of the stored document in bytes. */
  bytes: number
}

/**
 * Receipt of `POST /internal/artifacts/documents`. The lineage summary is
 * enough for the caller to name the version; no signed URL and no document
 * bytes ever travel back to the tool.
 */
export interface ArtifactDocumentWriteReceipt {
  artifactID: string
  title: string
  bytes: number
  document: ArtifactDocumentSummary
}

/**
 * Artifact surface availability, delivered with `/api/info` so the client can
 * hide the artifact entry without a second request.
 */
export interface ArtifactsSurfaceInfo {
  /** True only when a host URL and a signing key are both configured. */
  available: boolean
  /**
   * Origin (scheme + host + port) of the configured artifact host — the
   * origin every signed URL is minted on, derived server-side from
   * `ARTIFACT_HOST_URL`. The web pins image/PDF trust checks to it.
   * `null` while the surface is unavailable. Absent entirely in responses
   * from a BFF older than this field (additive, back-compatible).
   */
  origin?: string | null
}
