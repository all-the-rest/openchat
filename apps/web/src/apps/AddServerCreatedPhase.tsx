import { useEffect, useRef } from "react"
import type { CreatedMcpServer } from "@openchat/contracts"
import { ErrorBanner } from "../components/ErrorBanner"
import { useT } from "../i18n/provider"
import type { AppNotice } from "./errors"

/** Tool-inventory read state of the created phase. */
export type ToolsState = "loading" | "ready" | "unavailable" | "failed"

/** One preview row: a discovered tool name with its host classification word. */
export interface ToolPreview {
  name: string
  classification: string
}

/**
 * The add dialog's after-create phase: the created row's status line, the
 * read-only discovered-tools preview (per-tool controls are #71), the probe
 * test step, and Done. Extracted so the dialog stays under the file ceiling.
 */
export function AddServerCreatedPhase({
  created,
  statusText,
  tools,
  toolsState,
  toolsOffered,
  testOffered,
  testing,
  testFailure,
  testError,
  onTest,
  onClose,
}: {
  created: CreatedMcpServer
  /** Always-mounted live-region text (tools/test outcomes); null = silent. */
  statusText: string | null
  tools: ToolPreview[] | null
  toolsState: ToolsState
  toolsOffered: boolean
  testOffered: boolean
  testing: boolean
  testFailure: string | null
  testError: AppNotice | null
  onTest(): void
  onClose(): void
}) {
  const t = useT()
  const headingRef = useRef<HTMLHeadingElement>(null)

  useEffect(() => {
    headingRef.current?.focus()
  }, [])

  // Known classification vocabulary only; anything else reads as unknown,
  // never as a raw host string.
  const classificationLabel = (classification: string): string => {
    if (classification === "read") return t("apps.toolClass.read")
    if (classification === "write") return t("apps.toolClass.write")
    return t("apps.toolClass.unknown")
  }

  return (
    <div className="flex flex-col gap-3">
      <h3 ref={headingRef} tabIndex={-1} className="text-sm font-semibold">
        {created.name}
      </h3>
      <p className="text-sm text-secondary">
        {t(created.status === "disabled" ? "apps.add.created" : "apps.add.createdActive")}
      </p>
      <p
        role="status"
        aria-live="polite"
        data-testid="apps-add-test-ready"
        className="min-h-5 text-sm"
      >
        {statusText}
      </p>

      <div className="flex flex-col gap-1">
        <h4 className="text-sm font-medium">{t("apps.add.toolsTitle")}</h4>
        {toolsState === "ready" && tools !== null && tools.length > 0 ? (
          <ul className="flex flex-col gap-0.5">
            {tools.map((tool) => (
              <li
                key={tool.name}
                data-testid="apps-add-tool"
                className="flex flex-wrap items-center gap-2 text-sm"
              >
                <span className="min-w-0 font-medium break-all">{tool.name}</span>
                <span className="badge badge-sm badge-outline">
                  {classificationLabel(tool.classification)}
                </span>
              </li>
            ))}
          </ul>
        ) : !toolsOffered || toolsState === "unavailable" ? (
          <p className="text-xs text-muted">{t("apps.add.toolsUnavailable")}</p>
        ) : toolsState === "loading" ? (
          <p role="status" className="text-xs text-muted">
            {t("apps.add.toolsLoading")}
          </p>
        ) : toolsState === "failed" ? (
          <p className="text-xs text-muted">{t("apps.add.toolsLoadFailed")}</p>
        ) : (
          <p className="text-xs text-muted">{t("apps.add.toolsNone")}</p>
        )}
      </div>

      <div className="flex flex-col gap-1">
        <h4 className="text-sm font-medium">{t("apps.add.testTitle")}</h4>
        <p className="text-xs text-muted">{t("apps.add.testBody")}</p>
        {testOffered ? (
          <div className="flex flex-col items-start gap-2">
            <button
              type="button"
              data-testid="apps-add-test"
              onClick={onTest}
              disabled={testing}
              className="btn btn-sm pointer-coarse:min-h-11"
            >
              {testing ? t("apps.add.testing") : t("apps.add.testSubmit")}
            </button>
            {testFailure !== null ? <ErrorBanner message={testFailure} /> : null}
            {testError === null ? null : (
              <ErrorBanner message={t(testError.key, testError.vars)} />
            )}
          </div>
        ) : (
          <p className="text-xs text-muted">{t("apps.add.testUnsupported")}</p>
        )}
      </div>

      <div className="flex flex-wrap justify-end gap-2">
        <button
          type="button"
          data-testid="apps-add-done"
          onClick={onClose}
          disabled={testing}
          className="btn btn-primary btn-sm pointer-coarse:min-h-11"
        >
          {t("apps.add.done")}
        </button>
      </div>
    </div>
  )
}
