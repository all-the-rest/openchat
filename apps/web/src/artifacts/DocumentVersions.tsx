import type { DocumentVersionResponse } from "@openchat/contracts"
import { useId, useState } from "react"
import { useI18n, useT } from "../i18n/provider"
import { documentKindKey } from "./documentKind"
import { formatArtifactDate, formatBytes } from "./files"

/**
 * The lineage history under the editor. Every version is a native button row
 * (keyboard-operable without a roving tabindex), the head carries the current
 * badge, and restore is a two-step inline confirmation. Restoring never
 * rewrites history: it saves the old content as a new version on the head.
 */
export function DocumentVersions({
  versions,
  restoring,
  onRestore,
}: {
  versions: DocumentVersionResponse[]
  restoring: boolean
  onRestore: (version: DocumentVersionResponse) => void
}) {
  const t = useT()
  const { locale } = useI18n()
  const headingID = useId()
  const [confirming, setConfirming] = useState<string | null>(null)

  if (versions.length === 0) return null

  return (
    <section aria-labelledby={headingID} className="flex flex-col gap-2 border-t border-subtle pt-3">
      <h3 id={headingID} className="text-xs font-semibold uppercase tracking-wide text-muted">
        {t("document.versionsTitle")}
      </h3>
      <ul data-testid="document-version-list" className="flex max-h-48 flex-col gap-1 overflow-y-auto">
        {versions.map((version, index) => {
          const current = index === 0
          const pending = confirming === version.versionID
          return (
            <li
              key={version.versionID}
              data-testid="document-version"
              data-version={version.version}
              className="flex flex-wrap items-center justify-between gap-2 rounded-card px-2 py-1.5 text-sm hover:bg-surface"
            >
              <span className="flex min-w-0 items-baseline gap-2">
                <span className="font-medium">
                  {t("document.versionItem", { version: String(version.version) })}
                </span>
                <span className="truncate text-xs text-muted">
                  {t(documentKindKey(version.kind))} ·{" "}
                  {t("artifacts.meta", {
                    size: formatBytes(version.bytes, locale),
                    date: formatArtifactDate(version.createdAt, locale),
                  })}
                </span>
                {current ? (
                  <span className="badge badge-ghost badge-sm" data-testid="document-current-badge">
                    {t("document.current")}
                  </span>
                ) : null}
              </span>
              {current ? null : pending ? (
                <span className="flex items-center gap-1.5">
                  <span className="text-xs text-muted">
                    {t("document.restorePrompt", { version: String(version.version) })}
                  </span>
                  <button
                    type="button"
                    data-testid="document-restore-confirm"
                    disabled={restoring}
                    onClick={() => {
                      setConfirming(null)
                      onRestore(version)
                    }}
                    className="btn btn-primary btn-xs pointer-coarse:min-h-11"
                  >
                    {t("document.restoreConfirm")}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirming(null)}
                    className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
                  >
                    {t("document.cancel")}
                  </button>
                </span>
              ) : (
                <button
                  type="button"
                  data-testid="document-restore"
                  aria-label={t("document.restoreAction", { version: String(version.version) })}
                  disabled={restoring}
                  onClick={() => setConfirming(version.versionID)}
                  className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
                >
                  {t("document.restore")}
                </button>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
