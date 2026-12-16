import type { ArtifactResponse } from "@openchat/contracts"
import { artifactKind } from "@openchat/contracts/artifacts/mime"
import { isImageArtifact } from "./media"

/**
 * The `/library` partition of one `GET /api/artifacts` read. The grouping
 * signal is the stored, sniffed MIME (`artifactKind`), refined for images by
 * the same trust check the gallery has always applied:
 *
 * - documents: HTML and PDF artifacts (the previewable document kinds);
 * - images: image artifacts whose signed URL passes `isImageArtifact`
 *   against `artifactOrigin` (the `/api/info` pin, #104), so every seat can
 *   render them as a plain `<img>`;
 * - files: everything else — opaque binary artifacts, plus an image-kind
 *   artifact whose URL failed the trust check (it stays reachable as a row
 *   instead of vanishing; the viewer's own read re-mints a proper signed
 *   URL, so it renders normally there).
 *
 * The partition is exhaustive and disjoint: every returned artifact appears
 * in exactly one section, in the newest-first order the BFF sent.
 */
export interface LibraryGroups {
  documents: ArtifactResponse[]
  images: ArtifactResponse[]
  files: ArtifactResponse[]
}

export function partitionLibraryArtifacts(
  artifacts: readonly ArtifactResponse[],
  artifactOrigin: string | null,
): LibraryGroups {
  const documents: ArtifactResponse[] = []
  const images: ArtifactResponse[] = []
  const files: ArtifactResponse[] = []
  for (const artifact of artifacts) {
    if (isImageArtifact(artifact, artifactOrigin)) {
      images.push(artifact)
    } else if (artifactKind(artifact.mime) === "html" || artifactKind(artifact.mime) === "pdf") {
      documents.push(artifact)
    } else {
      files.push(artifact)
    }
  }
  return { documents, images, files }
}
