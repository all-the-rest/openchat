import type { GeneratedOutput } from "@openchat/contracts"
import { useId, useLayoutEffect, useRef, useState } from "react"
import { downloadPublishedOutput, publishedOutputPath } from "../api/published-outputs"
import { formatBytes, saveBlob } from "../artifacts/files"
import { useAuthOrNull } from "../auth/provider"
import { ErrorBanner } from "../components/ErrorBanner"
import { useI18n, useT } from "../i18n/provider"

function safePublishedName(title: string): string {
  return title.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, " ").replace(/^[\s.]+/, "").replace(/[\s.]+$/, "") || "attachment"
}

type OutputProps = { sessionID: string; output: GeneratedOutput; before?: string }

export function PublishedOutputCard(props: OutputProps) {
  const auth = useAuthOrNull()
  const scope = JSON.stringify([auth?.status, auth?.user, props.sessionID, props.output.id, props.output.sha256, props.before])
  return <ScopedOutputCard key={scope} {...props} />
}

function ScopedOutputCard({ sessionID, output, before }: OutputProps) {
  const t = useT()
  const { locale } = useI18n()
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const [textPreview, setTextPreview] = useState<string | null>(null)
  const [loadingText, setLoadingText] = useState(false)
  const [textFailed, setTextFailed] = useState(false)
  const textID = useId()
  const active = useRef<AbortController | null>(null)
  useLayoutEffect(() => () => { active.current?.abort(); active.current = null }, [])
  const image = output.mime === "image/png" || output.mime === "image/jpeg"
  const canPreviewText = output.mime === "text/plain" && output.byteLength <= 64 * 1024
  const kind = image ? t("artifacts.kind.image") : output.mime === "application/pdf" ? t("artifacts.kind.pdf") : output.mime === "text/plain" ? t("artifacts.documentKind.text") : t("artifacts.kind.file")
  const download = async () => {
    if (active.current) return
    const controller = new AbortController()
    active.current = controller
    setDownloading(true)
    setFailed(false)
    try {
      const blob = await downloadPublishedOutput(sessionID, output.id, before, controller.signal)
      if (active.current !== controller || controller.signal.aborted) return
      if (blob.size !== output.byteLength) throw new Error("Published output size mismatch")
      saveBlob(blob, safePublishedName(output.displayName))
    } catch {
      if (active.current === controller) setFailed(true)
    } finally {
      if (active.current === controller) {
        active.current = null
        setDownloading(false)
      }
    }
  }
  const previewText = async () => {
    if (!canPreviewText || active.current) return
    if (textPreview !== null) {
      setTextPreview(null)
      return
    }
    const controller = new AbortController()
    active.current = controller
    setLoadingText(true)
    setTextFailed(false)
    try {
      const blob = await downloadPublishedOutput(sessionID, output.id, before, controller.signal)
      if (active.current !== controller || controller.signal.aborted) return
      if (blob.size !== output.byteLength) throw new Error("Published output size mismatch")
      const decoded = new TextDecoder("utf-8", { fatal: true }).decode(await blob.arrayBuffer())
      if (active.current === controller && !controller.signal.aborted) setTextPreview(decoded)
    } catch {
      if (active.current === controller) setTextFailed(true)
    } finally {
      if (active.current === controller) {
        active.current = null
        setLoadingText(false)
      }
    }
  }
  return (
    <section data-testid="published-output-card" className="card card-sm max-w-image-card overflow-hidden rounded-card border border-subtle bg-surface">
      {image && !previewFailed ? (
        <img key={previewAttempt} loading="lazy" referrerPolicy="no-referrer" className="max-h-image-preview w-full object-contain"
          src={publishedOutputPath(sessionID, output.id, "preview", before)}
          alt={output.displayName} onError={() => setPreviewFailed(true)} />
      ) : null}
      <div className="card-body">
        <h3 className="break-all font-semibold">{output.displayName}</h3>
        <p className="text-sm text-muted">{kind} · {formatBytes(output.byteLength, locale)}</p>
        {image && previewFailed ? (
          <>
            <p role="status" className="text-sm text-muted">{t("artifacts.errorTitle")}</p>
            <button type="button" className="btn btn-sm pointer-coarse:min-h-11"
              onClick={() => { setPreviewAttempt((attempt) => attempt + 1); setPreviewFailed(false) }}>
              {t("artifacts.retry")}
            </button>
          </>
        ) : null}
        {failed ? <ErrorBanner message={t("artifacts.downloadFailed")} onDismiss={() => setFailed(false)} /> : null}
        {textFailed ? <ErrorBanner message={t("artifacts.errorTitle")} onDismiss={() => setTextFailed(false)} /> : null}
        <div className="card-actions">
          <button type="button" className="btn btn-outline btn-sm pointer-coarse:min-h-11"
            onClick={() => void download()} disabled={downloading || loadingText}>
            {downloading ? t("artifacts.downloading") : t("artifacts.download")}
          </button>
          {canPreviewText ? <button type="button" className="btn btn-sm pointer-coarse:min-h-11"
            aria-expanded={textPreview !== null} aria-controls={textID}
            onClick={() => void previewText()} disabled={downloading || loadingText}>
            {loadingText ? t("artifacts.viewerLoading") : t("document.preview")}
          </button> : null}
        </div>
        {canPreviewText ? <pre id={textID} hidden={textPreview === null}
          className="max-h-96 overflow-auto whitespace-pre-wrap break-all text-sm">{textPreview}</pre> : null}
      </div>
    </section>
  )
}
