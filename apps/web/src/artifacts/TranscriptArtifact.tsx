import type { ArtifactPart } from "@openchat/contracts"
import { useEffect, useState } from "react"
import { api } from "../api/client"
import { useArtifactOriginPin } from "../surface/SurfaceProvider"
import { useT } from "../i18n/provider"
import { ArtifactCard } from "./ArtifactCard"
import { DocumentPart } from "./DocumentPart"

/**
 * Transcript renderer for an `artifact` part. The legacy card carries an id,
 * not a signed URL: each mount reads the metadata so a long-lived message
 * never holds a URL that expired. A document part routes to the read-only
 * renderer instead; the wrapper stays hook-free so that path does no duplicate
 * metadata read or signed-URL mint before `DocumentPart` does its own.
 */
export function TranscriptArtifact({ part }: { part: ArtifactPart }) {
  return part.document ? <DocumentPart part={part} /> : <ArtifactTranscriptCard part={part} />
}

function ArtifactTranscriptCard({ part }: { part: ArtifactPart }) {
  const t = useT()
  const artifactOrigin = useArtifactOriginPin()
  const [artifact, setArtifact] = useState<Awaited<ReturnType<typeof api.artifact>> | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let active = true
    setArtifact(null)
    setFailed(false)
    void api
      .artifact(part.artifactID)
      .then((next) => {
        if (active) setArtifact(next)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [part.artifactID])

  if (artifact) return <ArtifactCard artifact={artifact} artifactOrigin={artifactOrigin} />
  return (
    <section data-testid="artifact-transcript-card" className="rounded-card border border-subtle bg-surface p-3">
      <h3 className="truncate text-sm font-semibold">{part.title}</h3>
      <p role={failed ? "alert" : "status"} className="mt-1 text-xs text-muted">
        {failed ? t("artifacts.missingBody") : t("artifacts.viewerLoading")}
      </p>
    </section>
  )
}
