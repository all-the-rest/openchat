import { useId, useState, type KeyboardEvent } from "react"
import { useT } from "../i18n/provider"
import { copyText } from "../lib/clipboard"
import {
  emailCopyText,
  emailMailtoHref,
  parseEmailDocument,
  rebuildEmailDocument,
  type EmailFields,
  type EmailRecipients,
} from "./emailDocument"

type EmailTab = "preview" | "source"

/**
 * Preview hardening (#190): the draft is untrusted markup. The empty sandbox
 * already blocks scripts and same-origin access; this policy also stops
 * passive subresources (tracking pixels, remote styles) from firing.
 */
export const EMAIL_PREVIEW_CSP =
  "default-src 'none'; style-src 'unsafe-inline'; img-src data:"

/** Inserts the CSP meta into the document head, or in front of the markup. */
export function emailPreviewDocument(html: string): string {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${EMAIL_PREVIEW_CSP}">`
  const head = /<head[^>]*>/i.exec(html)
  if (!head) return meta + html
  const at = head.index + head[0].length
  return html.slice(0, at) + meta + html.slice(at)
}

/**
 * The html-email host card: structured fields over one document draft.
 *
 * Subject reads and writes `<title>`; the body textarea edits the `<body>`
 * inner HTML; both changes rebuild the complete document through
 * `rebuildEmailDocument`, so the panel's existing dirty tracking, save with
 * `parentVersionID = head`, conflict UI and version list work unchanged.
 *
 * The recipients are panel state only. They never enter the draft and never
 * reach a stored version; they exist for Copy and Open-in-mail-app.
 *
 * The preview is a bridge-free sandbox: unvalidated draft markup is rendered
 * with an empty `sandbox` attribute (no scripts, no same-origin), never on the
 * artifact host and never with the bridge shim. The stored document keeps its
 * validated path.
 */
export function EmailDocumentFields({
  draft,
  onChange,
  describedBy,
}: {
  draft: string
  onChange(text: string): void
  /** The panel's byte counter, announced as the body's description. */
  describedBy?: string
}) {
  const t = useT()
  const [tab, setTab] = useState<EmailTab>("preview")
  const [recipients, setRecipients] = useState<EmailRecipients>({ to: "", cc: "", bcc: "" })
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle")
  const subjectID = useId()
  const toID = useId()
  const ccID = useId()
  const bccID = useId()
  const bodyID = useId()
  const previewTabID = useId()
  const sourceTabID = useId()
  const previewPanelID = useId()
  const sourcePanelID = useId()

  const fields = parseEmailDocument(draft)
  if (!fields) {
    return (
      <div className="flex flex-col gap-2">
        <p data-testid="email-unreadable" className="text-sm">
          {t("document.emailUnreadable")}
        </p>
        <pre
          data-testid="email-unreadable-source"
          className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-2 text-xs"
        >
          {draft}
        </pre>
      </div>
    )
  }

  const update = (patch: Partial<EmailFields>) => {
    setCopyState("idle")
    onChange(rebuildEmailDocument(draft, { ...fields, ...patch }))
  }

  const setRecipient = (key: keyof EmailRecipients, value: string) => {
    setCopyState("idle")
    setRecipients((current) => ({ ...current, [key]: value }))
  }

  const copy = async () => {
    const copied = await copyText(emailCopyText(draft, fields.subject, recipients))
    setCopyState(copied ? "copied" : "failed")
  }

  const tabID = (entry: EmailTab) => (entry === "preview" ? previewTabID : sourceTabID)
  const panelID = (entry: EmailTab) => (entry === "preview" ? previewPanelID : sourcePanelID)

  // Arrow keys move between the tabs (the WAI-ARIA tabs pattern); one tab
  // stays in the roving tab order.
  const onTabKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return
    event.preventDefault()
    const order: EmailTab[] = ["preview", "source"]
    const focused = order.findIndex((entry) => tabID(entry) === (event.target as HTMLElement).id)
    const from = focused === -1 ? order.indexOf(tab) : focused
    const delta = event.key === "ArrowRight" ? 1 : -1
    const next = order[(from + delta + order.length) % order.length] as EmailTab
    setTab(next)
    document.getElementById(tabID(next))?.focus()
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="grid gap-2">
        {(
          [
            ["to", toID, t("document.emailTo")],
            ["cc", ccID, t("document.emailCc")],
            ["bcc", bccID, t("document.emailBcc")],
          ] as const
        ).map(([key, id, label]) => (
          <label key={key} htmlFor={id} className="flex flex-col gap-1">
            <span className="text-xs font-medium">{label}</span>
            <input
              id={id}
              data-testid={`email-${key}`}
              type="text"
              inputMode="email"
              autoComplete="off"
              value={recipients[key]}
              onChange={(event) => setRecipient(key, event.target.value)}
              className="input input-sm min-w-0"
            />
          </label>
        ))}
      </div>

      <label htmlFor={subjectID} className="flex flex-col gap-1">
        <span className="text-xs font-medium">{t("document.emailSubject")}</span>
        <input
          id={subjectID}
          data-testid="email-subject"
          type="text"
          value={fields.subject}
          onChange={(event) => update({ subject: event.target.value })}
          className="input input-sm"
        />
      </label>

      <label htmlFor={bodyID} className="flex flex-col gap-1">
        <span className="text-xs font-medium">{t("document.emailBody")}</span>
        <textarea
          id={bodyID}
          data-testid="email-body"
          value={fields.body}
          aria-describedby={describedBy}
          spellCheck={false}
          onChange={(event) => update({ body: event.target.value })}
          className="textarea min-h-48 w-full resize-y font-mono text-xs leading-relaxed"
        />
      </label>

      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          data-testid="email-copy"
          onClick={() => void copy()}
          className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
        >
          {t("document.emailCopy")}
        </button>
        <a
          data-testid="email-open-in-mail"
          href={emailMailtoHref(fields.subject, recipients, fields.body)}
          className="btn btn-ghost btn-sm pointer-coarse:min-h-11"
        >
          {t("document.emailOpenInApp")}
        </a>
        <span role="status" aria-live="polite" className="text-xs text-muted">
          {copyState === "copied"
            ? t("document.emailCopied")
            : copyState === "failed"
              ? t("document.emailCopyFailed")
              : null}
        </span>
      </div>

      <div
        role="tablist"
        aria-label={t("document.emailPreviewTabs")}
        className="tabs tabs-box tabs-xs self-start"
        onKeyDown={onTabKeyDown}
      >
        {(["preview", "source"] as const).map((entry) => (
          <button
            key={entry}
            id={tabID(entry)}
            type="button"
            role="tab"
            aria-selected={tab === entry}
            aria-controls={panelID(entry)}
            tabIndex={tab === entry ? 0 : -1}
            data-testid={`email-tab-${entry}`}
            onClick={() => setTab(entry)}
            className="tab pointer-coarse:min-h-11"
          >
            {t(entry === "preview" ? "document.preview" : "document.source")}
          </button>
        ))}
      </div>

      <div
        role="tabpanel"
        id={previewPanelID}
        aria-labelledby={previewTabID}
        hidden={tab !== "preview"}
      >
        {tab === "preview" ? (
          <iframe
            data-testid="email-preview"
            title={t("document.emailPreviewTitle")}
            srcDoc={emailPreviewDocument(draft)}
            sandbox=""
            referrerPolicy="no-referrer"
            className="h-64 w-full rounded-card border border-subtle bg-white"
          />
        ) : null}
      </div>

      <div
        role="tabpanel"
        id={sourcePanelID}
        aria-labelledby={sourceTabID}
        hidden={tab !== "source"}
      >
        {tab === "source" ? (
          <pre
            data-testid="email-source"
            className="max-h-64 overflow-y-auto whitespace-pre-wrap break-words rounded-card border border-subtle bg-app p-2 text-xs"
          >
            {draft}
          </pre>
        ) : null}
      </div>
    </div>
  )
}
