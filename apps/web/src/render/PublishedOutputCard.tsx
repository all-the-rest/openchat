import type { GeneratedOutput } from "@openchat/contracts"
import { useState } from "react"
import { downloadPublishedOutput, publishedOutputPath } from "../api/published-outputs"
import { formatBytes, saveBlob } from "../artifacts/files"
import { ErrorBanner } from "../components/ErrorBanner"
import { useI18n, useT } from "../i18n/provider"

function safePublishedName(title: string): string {
  return title.replace(/[\u0000-\u001f\u007f/\\:*?"<>|]/g, " ").replace(/^[\s.]+/, "").replace(/[\s.]+$/, "") || "attachment"
}

export function PublishedOutputCard({
  sessionID, output, before,
}: { sessionID: string; output: GeneratedOutput; before?: string }) {
  const t = useT()
  const { locale } = useI18n()
  const [downloading, setDownloading] = useState(false)
  const [failed, setFailed] = useState(false)
  const [previewFailed, setPreviewFailed] = useState(false)
  const [previewAttempt, setPreviewAttempt] = useState(0)
  const image = output.mime === "image/png" || output.mime === "image/jpeg"
  const download = async () => {
    if (downloading) return
    setDownloading(true)
    setFailed(false)
    try {
      const blob = await downloadPublishedOutput(sessionID, output.id, before)
      saveBlob(blob, safePublishedName(output.displayName))
    } catch { setFailed(true) }
    finally { setDownloading(false) }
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
        <p className="text-sm text-muted">{formatBytes(output.byteLength, locale)}</p>
        {image && previewFailed ? (
          <button type="button" className="btn btn-sm pointer-coarse:min-h-11"
            onClick={() => { setPreviewAttempt((attempt) => attempt + 1); setPreviewFailed(false) }}>
            {t("artifacts.retry")}
          </button>
        ) : null}
        {failed ? <ErrorBanner message={t("artifacts.downloadFailed")} onDismiss={() => setFailed(false)} /> : null}
        <div className="card-actions">
          <button type="button" className="btn btn-outline btn-sm pointer-coarse:min-h-11"
            onClick={() => void download()} disabled={downloading}>
            {downloading ? t("artifacts.downloading") : t("artifacts.download")}
          </button>
        </div>
      </div>
    </section>
  )
}
