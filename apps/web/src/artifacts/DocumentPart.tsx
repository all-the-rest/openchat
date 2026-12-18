import type { ArtifactPart, ArtifactResponse, DocumentKind } from "@openchat/contracts"
import { useEffect, useRef, useState } from "react"
import { api } from "../api/client"
import { useArtifactOriginPin } from "../code/SurfaceProvider"
import { useT } from "../i18n/provider"
import { isTrustedArtifactUrl } from "./media"
import { ArtifactFrame } from "./parts"
import { documentKindKey } from "./documentKind"
import { useDocumentPanel } from "./documentPanel"

/**
 * Read-only renderer for a document `artifact` part. html-email is a static
 * document on the artifact host, framed with the same origin pin as the viewer;
 * markdown and text are escaped source in a capped region. The Edit action
 * appears only inside a transcript that owns the session side panel and only
 * for markdown/text: html-email stays read-only (the email form is a later
 * slice). The part carries no signed URL, so each mount reads the metadata
 * again.
 */
export function DocumentPart({ part }: { part: ArtifactPart }) {
  const t = useT()
  const artifactOrigin = useArtifactOriginPin()
  const openDocument = useDocumentPanel()
  const document = part.document
  const [meta, setMeta] = useState<ArtifactResponse | null>(null)
  const [failed, setFailed] = useState(false)
  const [source, setSource] = useState<string | null>(null)
  const [sourceFailed, setSourceFailed] = useState(false)
  const frameRef = useRef<HTMLIFrameElement>(null)

  useEffect(() => {
    let active = true
    setMeta(null)
    setFailed(false)
    setSource(null)
    setSourceFailed(false)
    void api
      .artifact(part.artifactID)
      .then((next) => {
        if (active) setMeta(next)
      })
      .catch(() => {
        if (active) setFailed(true)
      })
    return () => {
      active = false
    }
  }, [part.artifactID])

  const isSource = document?.kind === "markdown" || document?.kind === "text"
  useEffect(() => {
    if (!isSource || !meta) return
    let active = true
    void api
      .artifactDownload(meta.id)
      .then(async (blob) => {
        const text = await blob.text()
        if (active) setSource(text)
      })
      .catch(() => {
        if (active) setSourceFailed(true)
      })
    return () => {
      active = false
    }
  }, [isSource, meta])

  if (!document) return null
  const kind = document.kind as DocumentKind
  const editable =
    openDocument !== null && (kind === "markdown" || kind === "text")
  const metaLine = t("artifacts.documentVersionKind", {
    version: String(document.version),
    kind: t(documentKindKey(kind)),
  })
  const header = (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="truncate text-sm font-semibold">{part.title}</h3>
      <div className="flex items-center gap-2">
        <p className="text-xs text-muted">{metaLine}</p>
        {editable ? (
          <button
            type="button"
            data-testid="document-part-edit"
            onClick={() =>
              openDocument?.({
                documentID: document.documentID,
                versionID: document.versionID,
                contentID: part.artifactID,
                kind,
                title: part.title,
              })
            }
            className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
          >
            {t("document.edit")}
          </button>
        ) : null}
      </div>
    </div>
  )
  const status = failed ? t("artifacts.missingBody") : t("artifacts.viewerLoading")

  if (!meta) {
    return (
      <section
        data-testid="document-part"
        aria-label={part.title}
        className="rounded-card border border-subtle bg-surface p-3"
      >
        {header}
        <p role={failed ? "alert" : "status"} className="mt-2 text-xs text-muted">{status}</p>
      </section>
    )
  }

  if (kind === "html-email") {
    const trusted = isTrustedArtifactUrl(meta.url, meta.id, artifactOrigin)
    return (
      <section
        data-testid="document-part"
        aria-label={part.title}
        className="overflow-hidden rounded-card border border-subtle bg-surface p-3"
      >
        {header}
        {trusted ? (
          <div className="mt-2 h-64 w-full overflow-hidden rounded-card border border-subtle">
            <ArtifactFrame
              meta={meta}
              frameRef={frameRef}
              artifactOrigin={artifactOrigin}
              onLoad={() => {}}
              onError={() => {}}
            />
          </div>
        ) : (
          <p role="alert" className="mt-2 text-xs text-muted">
            {t("artifacts.documentUntrusted")}
          </p>
        )}
      </section>
    )
  }

  return (
    <section
      data-testid="document-part"
      aria-label={part.title}
      className="rounded-card border border-subtle bg-surface p-3"
    >
      {header}
      {sourceFailed ? (
        <p role="alert" className="mt-2 text-xs text-muted">
          {t("artifacts.documentSourceFailed")}
        </p>
      ) : source === null ? (
        <p role="status" className="mt-2 text-xs text-muted">{t("artifacts.viewerLoading")}</p>
      ) : (
        <pre
          data-testid="document-part-source"
          className="mt-2 max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-2 text-xs"
        >
          {source}
        </pre>
      )}
    </section>
  )
}
