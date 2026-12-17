import type { MemoryFact, MemorySource } from "@openchat/contracts"
import { useEffect, useRef, useState } from "react"
import { Link } from "react-router-dom"
import { request } from "../../api/transport"
import { useT } from "../../i18n/provider"
import { kindLabel, scopeLabel, statusLabel, trustLabel } from "./memory-labels"
import {
  actorKind, boundRawActor, effectiveStatus,
} from "./memory-view"

/**
 * Memory text is untrusted data: it is always rendered as plain React text,
 * never as Markdown or HTML. The fact/audit shapes come from the shared API.
 */
type T = ReturnType<typeof useT>

/** Known backend actors get a label; other recorded actors render raw. */
function actorLabel(t: T, actor: string | undefined): string {
  if (actor === undefined || actor === "") return t("memory.actor.notRecorded")
  switch (actorKind(actor)) {
    case "agent":
      return t("memory.actor.agent")
    case "owner":
      return t("memory.actor.owner")
    case "system":
      return t("memory.actor.system")
    default:
      return boundRawActor(actor)
  }
}

function SourceCell({ source }: { source: MemorySource | undefined }) {
  const t = useT()
  if (!source || (!source.sessionID && !source.messageID && !source.at)) {
    return <span>{t("memory.source.notRecorded")}</span>
  }
  const rest = [source.messageID, source.at].filter(Boolean).join(" · ")
  return (
    <span>
      {source.sessionID ? (
        <Link
          to={`/c/${encodeURIComponent(source.sessionID)}`}
          aria-label={`${t("memory.source.openChat")} ${source.sessionID}`}
          className="underline"
        >
          {source.sessionID}
        </Link>
      ) : null}
      {source.sessionID && rest ? " · " : ""}
      {rest}
    </span>
  )
}

interface FactRowProps {
  fact: MemoryFact
  /** Resolved provenance actor: fact-level `actor`, else audit-tail fallback. */
  actor: string | undefined
  /** Facts in the loaded set that superseded this one, derived client-side. */
  supersededBy: string[]
  nowMs: number
  onChanged: () => void
  /**
   * Called after a confirmed delete succeeds (panel already closed); the
   * page owns focus placement on the next row / Archive heading.
   */
  onDeleteConfirmed?: (id: string) => void
  /** Jump the archive filter to the given fact id (chain navigation). */
  onJumpTo: (id: string) => void
  /** Bounded text excerpt of a (possibly other) fact, for accessible names. */
  excerptFor: (id: string) => string
}

/** One fact: metadata columns, plain-text body and inline edit/delete controls. */
export function MemoryFactRow({ fact, actor, supersededBy, nowMs, onChanged, onDeleteConfirmed, onJumpTo, excerptFor }: FactRowProps) {
  const t = useT()
  const [editing, setEditing] = useState(false)
  const [text, setText] = useState(fact.text)
  const [topic, setTopic] = useState(fact.topic ?? "")
  const [editReason, setEditReason] = useState("")
  const [deleting, setDeleting] = useState(false)
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const editButtonRef = useRef<HTMLButtonElement | null>(null)
  const deleteToggleRef = useRef<HTMLButtonElement | null>(null)
  const saveButtonRef = useRef<HTMLButtonElement | null>(null)
  const confirmDeleteButtonRef = useRef<HTMLButtonElement | null>(null)
  const reasonInputRef = useRef<HTMLInputElement | null>(null)
  /** Save/cancel-edit settle: return focus to this row's Edit button, but only when focus was displaced to <body>. */
  const pendingEditFocus = useRef(false)
  /** Save/delete FAILURE settle: return focus to the invoker (Save / Confirm), displaced-only. */
  const pendingSaveFailureFocus = useRef(false)
  const pendingDeleteFailureFocus = useRef(false)

  useEffect(() => {
    if (!pendingEditFocus.current || editing) return
    pendingEditFocus.current = false
    if (document.activeElement === document.body || document.activeElement === null) {
      editButtonRef.current?.focus()
    }
  }, [editing])

  useEffect(() => {
    if (!pendingSaveFailureFocus.current || busy || !editing) return
    pendingSaveFailureFocus.current = false
    if (document.activeElement === document.body || document.activeElement === null) {
      saveButtonRef.current?.focus()
    }
  }, [busy, editing])

  useEffect(() => {
    if (!pendingDeleteFailureFocus.current || busy || !deleting) return
    pendingDeleteFailureFocus.current = false
    if (document.activeElement === document.body || document.activeElement === null) {
      confirmDeleteButtonRef.current?.focus()
    }
  }, [busy, deleting])

  useEffect(() => {
    if (deleting) reasonInputRef.current?.focus()
  }, [deleting])

  const supersedes = fact.supersedes ?? []
  const tags = fact.tags ?? []

  const save = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      await request<MemoryFact>(`/api/memory/${encodeURIComponent(fact.id)}`, {
        method: "PATCH",
        body: JSON.stringify({
          text, topic, ...(editReason.trim() ? { reason: editReason.trim() } : {}),
        }),
      })
      setEditing(false)
      setEditReason("")
      pendingEditFocus.current = true
      onChanged()
    } catch {
      pendingSaveFailureFocus.current = true
      setError(t("memory.saveFailed"))
    } finally {
      setBusy(false)
    }
  }

  const remove = async () => {
    if (busy || !reason.trim()) return
    setBusy(true)
    setError(null)
    try {
      await request(`/api/memory/${encodeURIComponent(fact.id)}`, {
        method: "DELETE",
        body: JSON.stringify({ reason: reason.trim() }),
      })
      setDeleting(false)
      setReason("")
      if (onDeleteConfirmed) onDeleteConfirmed(fact.id)
      else onChanged()
    } catch {
      pendingDeleteFailureFocus.current = true
      setError(t("memory.deleteFailed"))
    } finally {
      setBusy(false)
    }
  }

  const chainLink = (id: string, direction: "supersedes" | "supersededBy") => (
    <button
      key={id}
      type="button"
      data-testid="memory-chain-link"
      data-chain-target={id}
      aria-label={t(
        direction === "supersedes" ? "memory.chain.supersedesFact" : "memory.chain.supersededByFact",
        { id, excerpt: excerptFor(id) },
      )}
      onClick={() => onJumpTo(id)}
      className="inline-flex min-h-6 items-center px-1 font-mono text-xs underline"
    >
      {id}
    </button>
  )

  return (
    <tr data-testid="memory-row" data-fact-id={fact.id} tabIndex={-1} className="border-b border-subtle align-top text-sm">
      <td className="break-words px-2 py-2 font-mono text-xs">{fact.id}</td>
      <td className="px-2 py-2">{kindLabel(t, fact.kind)}</td>
      <td className="px-2 py-2">
        {editing ? topic : fact.topic}
        {tags.length > 0 ? (
          <span data-testid="memory-tags" className="mt-1 block text-xs text-muted">
            <span className="sr-only">{t("memory.col.tags")}: </span>
            {tags.join(", ")}
          </span>
        ) : null}
      </td>
      <td className="px-2 py-2">
        {statusLabel(t, effectiveStatus(fact, nowMs))}
        {/* Absent scope is unknown: render no badge at all, never a guess. */}
        {fact.scope ? <span data-testid="memory-scope" className="ml-1 text-xs text-muted">{scopeLabel(t, fact.scope)}</span> : null}
      </td>
      <td className="px-2 py-2">{trustLabel(t, fact.trust)}</td>
      <td className="px-2 py-2 text-xs" data-testid="memory-actor">
        {actorLabel(t, actor)}
      </td>
      <td className="max-w-md px-2 py-2">
        {editing ? (
          <div className="flex flex-col gap-2">
            <label htmlFor={`memory-text-${fact.id}`} className="sr-only">
              {t("memory.textLabel")}
            </label>
            <textarea
              id={`memory-text-${fact.id}`}
              data-testid="memory-edit-text"
              value={text}
              onChange={(event) => setText(event.target.value)}
              rows={3}
              className="w-full rounded-row border border-subtle bg-surface p-2 text-sm"
            />
            <label htmlFor={`memory-topic-${fact.id}`} className="sr-only">
              {t("memory.topicLabel")}
            </label>
            <input
              id={`memory-topic-${fact.id}`}
              data-testid="memory-edit-topic"
              value={topic}
              onChange={(event) => setTopic(event.target.value)}
              className="w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm pointer-coarse:min-h-11"
            />
            <label htmlFor={`memory-edit-reason-${fact.id}`} className="sr-only">
              {t("memory.editReasonLabel")}
            </label>
            <input
              id={`memory-edit-reason-${fact.id}`}
              data-testid="memory-edit-reason"
              value={editReason}
              onChange={(event) => setEditReason(event.target.value)}
              placeholder={t("memory.editReasonPlaceholder")}
              maxLength={500}
              className="w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm pointer-coarse:min-h-11"
            />
          </div>
        ) : (
          // Plain text only: React escapes children, so no Markdown/HTML runs.
          <span data-testid="memory-text" className="whitespace-pre-wrap break-words">
            {fact.text}
          </span>
        )}
        {supersedes.length > 0 || supersededBy.length > 0 || fact.reason ? (
          <div data-testid="memory-chain" className="mt-1 flex flex-col gap-1 text-xs text-muted">
            {supersedes.length > 0 ? (
              <span>
                {t("memory.chain.supersedes")}:{" "}
                {supersedes.map((id, index) => (
                  <span key={id}>{index > 0 ? " " : null}{chainLink(id, "supersedes")}</span>
                ))}
              </span>
            ) : null}
            {supersedes.length > 0 || fact.reason ? (
              <span data-testid="memory-chain-reason">
                {t("memory.chain.reason")}:{" "}
                {fact.reason ? (
                  <span className="whitespace-pre-wrap break-words">{fact.reason}</span>
                ) : (
                  t("memory.chain.reasonNotRecorded")
                )}
              </span>
            ) : null}
            {supersededBy.length > 0 ? (
              <span>
                {t("memory.chain.supersededBy")}:{" "}
                {supersededBy.map((id, index) => (
                  <span key={id}>{index > 0 ? " " : null}{chainLink(id, "supersededBy")}</span>
                ))}
              </span>
            ) : null}
          </div>
        ) : null}
      </td>
      <td className="px-2 py-2 text-xs text-muted" data-testid="memory-source">
        <SourceCell source={fact.source} />
      </td>
      <td className="px-2 py-2 text-xs text-muted" data-testid="memory-created">
        {fact.createdAt ? fact.createdAt : t("memory.date.notRecorded")}
      </td>
      <td className="px-2 py-2 text-xs text-muted" data-testid="memory-confirmed">
        {fact.lastConfirmedAt ? fact.lastConfirmedAt : t("memory.date.notRecorded")}
      </td>
      <td className="px-2 py-2 text-xs text-muted" data-testid="memory-expires">
        {fact.expiresAt ?? t("memory.neverExpires")}
      </td>
      <td className="px-2 py-2">
        <div className="flex flex-col items-start gap-2">
          {editing ? (
            <>
              <button
                type="button"
                ref={saveButtonRef}
                data-testid="memory-save"
                aria-label={t("memory.action.saveFact", { id: fact.id })}
                onClick={() => void save()}
                disabled={busy}
                className="btn btn-primary btn-xs pointer-coarse:min-h-11"
              >
                {t("memory.save")}
              </button>
              <button
                type="button"
                aria-label={t("memory.action.cancelEdit", { id: fact.id })}
                onClick={() => { setEditing(false); setEditReason(""); pendingEditFocus.current = true }}
                disabled={busy}
                className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
              >
                {t("memory.cancel")}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                ref={editButtonRef}
                data-testid="memory-edit"
                aria-label={t("memory.action.editFact", { id: fact.id })}
                onClick={() => { setEditReason(""); setEditing(true) }}
                className="btn btn-ghost btn-xs"
              >
                {t("memory.edit")}
              </button>
              <button
                type="button"
                ref={deleteToggleRef}
                data-testid="memory-delete-toggle"
                aria-label={t("memory.action.deleteFact", { id: fact.id })}
                aria-expanded={deleting}
                aria-controls={deleting ? `memory-delete-panel-${fact.id}` : undefined}
                onClick={() => setDeleting(true)}
                className="btn btn-ghost btn-xs text-error"
              >
                {t("memory.delete")}
              </button>
            </>
          )}
          {deleting ? (
            <div
              id={`memory-delete-panel-${fact.id}`}
              className="flex flex-col gap-2 rounded-row border border-subtle p-2"
            >
              <label htmlFor={`memory-reason-${fact.id}`} className="text-xs text-secondary">
                {t("memory.deleteReasonLabel")}
              </label>
              <input
                ref={reasonInputRef}
                id={`memory-reason-${fact.id}`}
                type="text"
                data-testid="memory-delete-reason"
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                placeholder={t("memory.deleteReasonPlaceholder")}
                className="w-full rounded-row border border-subtle bg-surface px-2 py-1 text-sm pointer-coarse:min-h-11"
              />
              <button
                type="button"
                ref={confirmDeleteButtonRef}
                data-testid="memory-delete"
                aria-label={t("memory.action.confirmDeleteFact", { id: fact.id })}
                onClick={() => void remove()}
                disabled={busy || reason.trim().length === 0}
                className="btn btn-error btn-xs pointer-coarse:min-h-11"
              >
                {t("memory.deleteConfirm")}
              </button>
              <button
                type="button"
                data-testid="memory-delete-cancel"
                aria-label={t("memory.action.cancelDelete", { id: fact.id })}
                onClick={() => {
                  setDeleting(false)
                  deleteToggleRef.current?.focus()
                }}
                disabled={busy}
                className="btn btn-ghost btn-xs pointer-coarse:min-h-11"
              >
                {t("memory.cancel")}
              </button>
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-xs text-error">
              {error}
            </p>
          ) : null}
        </div>
      </td>
    </tr>
  )
}
