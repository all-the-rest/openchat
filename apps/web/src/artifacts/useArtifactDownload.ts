import type { ArtifactResponse } from "@openchat/contracts"
import { useState } from "react"
import { api } from "../api/client"
import { artifactFilename, saveBlob } from "./files"

/** A download never navigates to the signed URL and leaves no signed link behind. */
export function useArtifactDownload(artifact: ArtifactResponse | null) {
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  const download = async () => {
    if (!artifact || downloading) return
    setDownloading(true)
    setFailed(false)
    try {
      const blob = await api.artifactDownload(artifact.id)
      saveBlob(blob, artifactFilename(artifact.title, artifact.mime))
    } catch {
      setFailed(true)
    } finally {
      setDownloading(false)
    }
  }
  return { download, downloading, failed, dismiss: () => setFailed(false) }
}
