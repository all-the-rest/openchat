import type { ArtifactResponse } from "@openchat/contracts"
import { isArtifactImageMime, ARTIFACT_PDF_MIME } from "@openchat/contracts/artifacts/mime"

/**
 * A fresh signed URL is always absolute http(s) with no embedded credentials.
 * A non-owner's document carries one extra segment, the 32-hex owner
 * namespace the BFF signed (`/a/o/<namespace>/<id>`); the legacy owner's
 * stays `/a/<id>`.
 */
const SIGNED_PATH = /\/a\/(?:o\/([0-9a-f]{32})\/)?([0-9a-f]{64})$/
const EXPIRY = /^[0-9]{1,15}$/
const SIGNATURE = /^[A-Za-z0-9_-]{43}$/

/**
 * The browser never assembles an artifact URL. This is only a trust check on a
 * URL the BFF returned: an image `src` must be a signed URL for the same id
 * on the pinned artifact origin (compared as parsed `URL.origin`, so a
 * foreign host with a well-formed signed-URL shape fails). A data:, relative
 * or third-party URL fails and the card downgrades to the generic shape.
 *
 * The pin is required and fail-closed (#104, hardened in the F17 security
 * round): `null` — and, by construction, an omitted/`undefined` pin from
 * any untyped caller — trusts nothing. There is no shape-only fallback:
 * a seat that cannot name its trusted origin renders the generic card /
 * files bucket instead of an `<img>`/frame.
 */
export function isTrustedArtifactUrl(
  url: string,
  id: string,
  artifactOrigin: string | null,
): boolean {
  if (!url || !id) return false
  if (artifactOrigin == null) return false
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false
  if (parsed.username || parsed.password) return false
  if (!isArtifactId(id)) return false
  try {
    if (parsed.origin !== new URL(artifactOrigin).origin) return false
  } catch {
    return false
  }
  const path = parsed.pathname.replace(/\/+$/, "")
  const match = SIGNED_PATH.exec(path)
  if (!match || match[2] !== id) return false
  return (
    EXPIRY.test(parsed.searchParams.get("exp") ?? "") &&
    SIGNATURE.test(parsed.searchParams.get("sig") ?? "")
  )
}

function isArtifactId(value: string): boolean {
  return /^[0-9a-f]{64}$/.test(value)
}

/** Only the four sniffed image types may become an `<img>`. */
export function isImageArtifact(
  artifact: Pick<ArtifactResponse, "id" | "url" | "mime">,
  artifactOrigin: string | null,
): boolean {
  if (!artifact.mime || !isArtifactImageMime(artifact.mime)) return false
  return isTrustedArtifactUrl(artifact.url, artifact.id, artifactOrigin)
}

/** PDFs use the sandboxed viewer; their bytes are never injected as HTML. */
export function isPdfArtifact(artifact: Pick<ArtifactResponse, "mime">): boolean {
  return artifact.mime === ARTIFACT_PDF_MIME
}
